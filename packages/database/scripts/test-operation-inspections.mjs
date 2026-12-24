import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'operation_inspection_' + randomUUID().replaceAll('-', '');
const target = new URL(base);
target.pathname = '/' + database;
const connection = assertLocalTestDatabase(target.toString());
const bin = process.env.PSQL_PATH ?? 'psql';
const args = (url) => [
  '-X',
  '-qAt',
  '-v',
  'ON_ERROR_STOP=1',
  '-v',
  'VERBOSITY=verbose',
  '-d',
  url,
];
const run = (sql, url = connection, timeout = 120000) => {
  const result = spawnSync(bin, args(url), {
    input: sql,
    encoding: 'utf8',
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(result.stderr || 'psql exited without a result');
  if (result.stderr) process.stderr.write(result.stderr);
  return result.stdout.trim();
};
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const owner = '11111111-1111-4111-8111-111111111111';
const begin = (actor = owner) =>
  "begin isolation level read committed;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
  literal(actor) +
  ';set local role authenticated;';
const auth = (sql, actor = owner) => begin(actor) + sql + ';commit;';
const children = new Set();
const schemaDirectory = mkdtempSync(
  join(tmpdir(), 'operation-inspection-contract-'),
);
let lockWaits = 0;
let competingCases = 0;
async function until(check, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + label);
}
function session(sql, name, actor = owner, hold = false) {
  // PostgreSQL truncates application_name at 63 bytes. Give every session a
  // bounded independent identity so descriptive labels cannot be truncated
  // into a collision or disappear from the exact waiter/holder assertion.
  const applicationName = 'inspection_' + randomUUID();
  const child = spawn(bin, args(connection), {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const state = { child, output: '', error: '', closed: false, done: null };
  children.add(state);
  child.stdout.on('data', (part) => (state.output += String(part)));
  child.stderr.on('data', (part) => (state.error += String(part)));
  child.stdin.on('error', (error) => (state.error += error.message));
  state.done = new Promise((resolve) => {
    child.on('error', (error) => (state.error += error.message));
    child.on('close', (code) => {
      state.closed = true;
      children.delete(state);
      resolve({ code, output: state.output.trim(), error: state.error });
    });
  });
  const marker = 'held_' + randomUUID().replaceAll('-', '');
  child.stdin.write(
    'set application_name=' +
      literal(applicationName) +
      ';' +
      begin(actor) +
      sql +
      ';',
  );
  if (hold) child.stdin.write('select ' + literal(marker) + ';\n');
  else child.stdin.end('commit;\n');
  return {
    name: applicationName,
    done: state.done,
    diagnostic: () => ({
      label: name,
      applicationName,
      clientPid: child.pid,
      closed: state.closed,
      output: state.output.slice(-3000),
      error: state.error.slice(-3000),
    }),
    async ready() {
      await until(() => {
        if (state.closed)
          throw new Error(state.error || name + ' closed before its hold');
        return state.output.split(/\r?\n/).includes(marker);
      }, 'canonical operation completes while its transaction remains open');
    },
    assertOpen() {
      assert.ok(!state.closed, state.error || 'Competing session closed');
    },
    finish(command) {
      assert.ok(['commit', 'rollback'].includes(command));
      child.stdin.end(command + ';\n');
    },
  };
}
async function waiting(waiter, holder) {
  try {
    await until(() => {
      waiter.assertOpen();
      holder.assertOpen();
      return (
        run(
          'select count(*) from pg_stat_activity w join pg_stat_activity h on h.pid=any(pg_blocking_pids(w.pid)) where w.datname=' +
            literal(database) +
            ' and h.datname=' +
            literal(database) +
            ' and w.application_name=' +
            literal(waiter.name) +
            ' and h.application_name=' +
            literal(holder.name) +
            " and w.wait_event_type='Lock'",
        ) === '1'
      );
    }, 'exact competing session waits on the authoritative canonical row lock');
    lockWaits++;
  } catch (error) {
    const activity = run(
      'select coalesce(jsonb_agg(jsonb_build_object(' +
        "'pid',pid,'application',application_name,'state',state,'waitType',wait_event_type,'wait',wait_event," +
        "'blockedBy',pg_blocking_pids(pid),'query',left(query,1200))),'[]'::jsonb) from pg_stat_activity where datname=" +
        literal(database) +
        ' and application_name in (' +
        [waiter.name, holder.name].map(literal).join(',') +
        ')',
    );
    throw new Error(
      String(error) +
        '\n' +
        JSON.stringify({
          waiter: waiter.diagnostic(),
          holder: holder.diagnostic(),
          activity: JSON.parse(activity),
        }),
    );
  }
}
const passed = (label) => console.log('PASS: ' + label);
let suiteFailed = false;
run('create database "' + database + '"', base);
try {
  const initialized = spawnSync(
    process.execPath,
    [
      'packages/database/scripts/verify.mjs',
      ...(verifyCanonical ? [] : ['--initialize-only']),
    ],
    {
      encoding: 'utf8',
      timeout: verifyCanonical ? 900000 : 300000,
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
        OPERATION_INSPECTION_HARNESS_RUNNING: '1',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical)
    passed(
      'the complete canonical database regression suite accepts the additive inspection migration',
    );
  if (!process.argv.includes('--skip-types')) {
    for (const mode of process.argv.includes('--generate-types')
      ? [[], ['--check']]
      : [['--check']]) {
      const types = spawnSync(
        process.execPath,
        ['packages/database/scripts/generate-types.mjs', ...mode],
        {
          encoding: 'utf8',
          timeout: 30000,
          env: { ...process.env, TEST_DATABASE_URL: connection },
        },
      );
      assert.equal(types.error, undefined);
      assert.equal(types.status, 0, types.stderr);
    }
    passed('applied inspection RPC types match the generated catalog');
  }
  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
    /rollback;\s*$/i,
    '',
  );
  const operations = readFileSync(file('tests/operations.sql'), 'utf8');
  const boundary = " perform public.operations_plan(org,'approve'";
  assert.ok(operations.includes(boundary));
  run(
    execution +
      operations.slice(0, operations.indexOf(boundary)) +
      'end$$;commit;',
  );
  const project = run(
    `select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'`,
  );
  const plan = run(
    `select id from public.execution_plans where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb';
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  run(
    auth(
      `select public.save_commercial_entity(${literal(org)},'project_areas',${value({ project_id: project, name: 'Retained inspection fixture room' })})`,
    ),
  );
  const template = run(
    auth(
      `select public.operations_save(${literal(org)},'inspection_templates',${value(
        {
          name: 'Retained formal inspection',
          kind: 'quality',
          is_final: true,
          mandatory: true,
          active: true,
          checklist: [
            { key: 'required', label: ' Required checkpoint ', required: true },
            { key: 'optional', label: 'Optional checkpoint', required: false },
          ],
        },
      )})`,
    ),
  );
  const { build } = await import('esbuild');
  const bundle = await build({
    stdin: {
      contents: `export * as model from './apps/business-app/src/app/dashboard/operations/operation-inspection-model';
      export * as command from './apps/business-app/src/app/dashboard/operations/operation-inspection-command';
      export * as form from './apps/business-app/src/app/dashboard/operations/operation-inspection-form';
      export {parseOperationInspectionContext} from './apps/business-app/src/app/dashboard/operations/operation-inspection-data';`,
      resolveDir: process.cwd(),
      sourcefile: 'inspection-contract.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    plugins: [
      {
        name: 'isolated-contract',
        setup(build) {
          build.onResolve(
            { filter: /^(server-only|@business-os\/auth\/server)$/ },
            (args) => ({ path: args.path, namespace: 'stub' }),
          );
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export async function pageServices(){throw Error("Unexpected service")}',
          }));
        },
      },
    ],
  });
  const contractFile = join(schemaDirectory, 'contract.mjs');
  writeFileSync(contractFile, bundle.outputFiles[0].text);
  const {
    model,
    command: commands,
    form,
    parseOperationInspectionContext,
  } = await import(pathToFileURL(contractFile).href);
  const evidence = [];
  const exportEvidence = () => {
    if (process.env.OPERATION_INSPECTION_EVIDENCE_FILE)
      writeFileSync(
        process.env.OPERATION_INSPECTION_EVIDENCE_FILE,
        JSON.stringify(evidence),
      );
  };
  const context = (actor = owner) =>
    json(
      `select public.operation_inspection_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const interoperable = async (c, receipt, prepared, actor = owner) => {
    if (c) parseOperationInspectionContext(c, org, project, actor);
    const original = prepared
      ? {
          operation: prepared.operation,
          projectId: project,
          target: prepared.target,
          values: prepared.values,
        }
      : undefined;
    if (prepared)
      model.validateOperationInspectionSubmission(original, prepared.source);
    if (receipt) {
      assert.equal(receipt.actor_id, actor);
      const parsed = model.operationInspectionReceiptSchema.parse({
        ok: true,
        operation: receipt.operation,
        projectId: receipt.project_id,
        submissionId: receipt.submission_id,
        target: receipt.target,
        values: receipt.values,
        result: receipt.result,
      });
      assert.equal(
        await model.operationInspectionReceiptMatches(
          parsed,
          original,
          receipt.submission_id,
          prepared.source,
        ),
        true,
        'actual SQL receipt matches its exact captured TS source',
      );
    }
    evidence.push({
      org,
      project,
      actor,
      context: c,
      receipt,
      original,
      source: prepared?.source,
      review: prepared?.review,
      identity: prepared?.identity,
      originalContext: prepared?.originalContext,
      checkCommand: !!prepared,
    });
    exportEvidence();
  };
  const prepare = (action, id = null, overrides = {}, actor = owner) => {
    const originalContext = context(actor),
      c = parseOperationInspectionContext(originalContext, org, project, actor);
    assert.equal(c.access.complete, true, c.reason);
    const identity = {
      operation: action,
      projectId: project,
      mode: id ? 'record' : 'creation',
      recordId: id ?? randomUUID(),
    };
    const row = c.records.find((entry) => entry.record.id === id)?.record;
    let values = form.newOperationInspectionForm(action, project, row);
    if (action === 'inspection_create')
      values = {
        ...values,
        template_id: template,
        inspector_id: actor,
        area_id: c.choices.areas?.[0]?.proof.id ?? '',
        work_package_id: c.choices.packages?.[0]?.proof.id ?? '',
        notes: 'Original inspection notes',
      };
    if (action === 'inspection_approve')
      values = {
        ...values,
        status: 'passed',
        results: values.results.map((x) => ({ ...x, result: 'pass' })),
      };
    values = { ...values, ...overrides };
    const review = model.reviewOperationInspection(c, identity, values);
    const submitted = model.operationInspectionSubmission(
      identity,
      values,
      review,
    );
    return {
      ...submitted.command,
      key: randomUUID(),
      source: submitted.source,
      review,
      identity,
      originalContext,
    };
  };
  const rpc = (prepared, read = false, organization = org) =>
    `select public.operation_inspection_${read ? 'receipt_read' : 'commit'}(${literal(organization)},${literal(project)},${literal(prepared.operation)},${value(prepared.target)},${value(prepared.values)},${literal(prepared.key)})`;
  const send = async (prepared, actor = owner) => {
    const receipt = json(rpc(prepared), actor);
    await interoperable(context(actor), receipt, prepared, actor);
    return receipt;
  };
  const rejects = (sql, code = '40001', actor = owner) => {
    const result = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 40000,
    });
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, new RegExp(code));
    assert.doesNotMatch(result.stderr, /40P01/);
    return result;
  };
  const snapshot = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'inspections',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.project_inspections x where organization_id=${literal(org)}),
    'plans',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.execution_plans x where organization_id=${literal(org)}),
    'revisions',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.execution_plan_revisions x where organization_id=${literal(org)}),
    'packages',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.work_packages x where organization_id=${literal(org)}),
    'milestones',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.project_milestones x where organization_id=${literal(org)}),
    'tasks',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.project_tasks x where organization_id=${literal(org)}),
    'dependencies',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.task_dependencies x where organization_id=${literal(org)}),
    'snags',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.project_snags x where organization_id=${literal(org)}),
    'handovers',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.handover_records x where organization_id=${literal(org)}),
    'stages',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from private.construction_project_stages x where organization_id=${literal(org)}),
    'receipts',(select coalesce(jsonb_agg(to_jsonb(x) order by submission_id),'[]') from private.operation_inspection_receipts x where organization_id=${literal(org)}),
    'sources',(select coalesce(jsonb_agg(to_jsonb(x) order by kind,id),'[]') from private.operation_inspection_sources x where organization_id=${literal(org)}),
    'companySources',(select coalesce(jsonb_agg(to_jsonb(x) order by kind,id),'[]') from private.operation_inspection_company_sources x where organization_id=${literal(org)}),
    'adminSources',(select coalesce(jsonb_agg(to_jsonb(x) order by action),'[]') from private.operation_admin_epochs x where organization_id=${literal(org)}),
    'sequences',(select coalesce(jsonb_agg(to_jsonb(x) order by kind,year),'[]') from private.finance_sequences x where organization_id=${literal(org)}),
    'events',(select count(*) from public.project_execution_events where organization_id=${literal(org)}),
    'financial',jsonb_build_object('payments',(select count(*) from public.payments where organization_id=${literal(org)}),'receipts',(select count(*) from public.receipts where organization_id=${literal(org)}),'invoices',(select count(*) from public.invoices where organization_id=${literal(org)}),'stock',(select count(*) from public.inventory_transactions where organization_id=${literal(org)})))`),
    );
  const identityBefore = snapshot();
  run(
    readFileSync(
      file('tests/operation-inspection-source-identities.sql'),
      'utf8',
    ),
  );
  assert.deepEqual(snapshot(), identityBefore);
  passed(
    'bounded inspection and administration dependency identities preserve old and new moves and roll every probe epoch back exactly',
  );
  const initial = snapshot(),
    creation = prepare('inspection_create');
  await interoperable(creation.originalContext, undefined, creation);
  assert.equal(json(rpc(creation, true)), null);
  assert.deepEqual(snapshot(), initial);
  passed(
    'complete inspection source and unknown receipt reads do not reserve commands or mutate business records',
  );
  let inspectionId = null;
  for (const action of [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]) {
    const prepared =
        action === 'inspection_create'
          ? creation
          : prepare(action, inspectionId),
      before = snapshot(),
      receipt = await send(prepared),
      after = snapshot();
    inspectionId = receipt.result.id;
    assert.equal(receipt.result.version, prepared.target.version + 1);
    assert.deepEqual(receipt.target, prepared.target);
    assert.deepEqual(receipt.values, prepared.values);
    for (const key of [
      'plans',
      'revisions',
      'packages',
      'milestones',
      'tasks',
      'dependencies',
      'snags',
      'handovers',
      'stages',
      'financial',
    ])
      assert.deepEqual(after[key], before[key], action + ' preserves ' + key);
    assert.equal(after.events, before.events + 1);
    assert.deepEqual(json(rpc(prepared)), receipt);
    assert.deepEqual(json(rpc(prepared, true)), receipt);
    assert.deepEqual(snapshot(), after);
  }
  passed(
    'all three canonical inspection actions retain exact raw originals full physical effects and sealed approval documents without plan axes',
  );
  const canonical = (operation, input, actor = owner) =>
    run(
      auth(
        `select public.operations_inspection(${literal(org)},${literal(operation)},${value(input)})`,
        actor,
      ),
    );
  const configure = (entity, input) =>
    run(
      auth(
        `select public.operations_save(${literal(org)},${literal(entity)},${value(input)})`,
      ),
    );
  const updateTemplate = (id, changes) =>
    configure('inspection_templates', {
      id,
      version: Number(
        run(
          `select version from public.inspection_templates where id=${literal(id)}`,
        ),
      ),
      ...changes,
    });
  const make = async (operation, actor = owner) =>
    operation === 'inspection_create'
      ? prepare(operation, null, {}, actor)
      : prepare(
          operation,
          (await send(prepare('inspection_create', null, {}, actor), actor))
            .result.id,
          {},
          actor,
        );
  const row = (id) =>
    JSON.parse(
      run(
        `select to_jsonb(i) from public.project_inspections i where id=${literal(id)}`,
      ),
    );
  const ordinaryOne = prepare('inspection_create'),
    ordinaryTwo = prepare('inspection_create');
  assert.notEqual(ordinaryOne.identity.recordId, ordinaryTwo.identity.recordId);
  assert.deepEqual(ordinaryOne.target, ordinaryTwo.target);
  const oneReceipt = await send(ordinaryOne),
    twoReceipt = await send(ordinaryTwo);
  assert.notEqual(oneReceipt.result.id, twoReceipt.result.id);
  assert.notEqual(
    oneReceipt.result.record.number,
    twoReceipt.result.record.number,
  );
  assert.deepEqual(context().creation, ordinaryOne.originalContext.creation);
  passed(
    'independent ordinary creations retain separate preparation and submission identities without invalidating one another',
  );

  const selectedBefore = prepare('inspection_create');
  const otherTemplate = configure('inspection_templates', {
    name: 'Unselected inspection template',
    checklist: [{ key: 'other', label: 'Other checkpoint', required: false }],
  });
  updateTemplate(otherTemplate, { name: 'Unselected template edited' });
  const otherArea = run(
    auth(
      `select public.save_commercial_entity(${literal(org)},'project_areas',${value({ project_id: project, name: 'Unselected inspection room' })})`,
    ),
  );
  const otherPackage = configure('work_packages', {
    project_id: project,
    plan_id: plan,
    name: 'Unselected inspection package',
  });
  assert.deepEqual(context().creation, selectedBefore.originalContext.creation);
  await send(selectedBefore);
  const areaSnapshot = context().choices.areas.find(
    (x) => x.proof.id === otherArea,
  );
  run(
    auth(
      `select public.save_commercial_entity(${literal(org)},'project_areas',${value({ id: otherArea, version: areaSnapshot.proof.version, status: 'inactive' })})`,
    ),
  );
  const packageVersion = Number(
    run(
      `select version from public.work_packages where id=${literal(otherPackage)}`,
    ),
  );
  configure('work_packages', {
    id: otherPackage,
    version: packageVersion,
    scope_state: 'no_longer_required',
  });
  const nonActive = prepare('inspection_create', null, {
    area_id: otherArea,
    work_package_id: otherPackage,
  });
  const nonActiveResult = await send(nonActive);
  assert.equal(nonActiveResult.result.record.area_id, otherArea);
  assert.equal(nonActiveResult.result.record.work_package_id, otherPackage);
  passed(
    'unselected catalog mutations do not stale selected proofs and same-project references preserve canonical eligibility without added active or plan-state rules',
  );

  const original = await send(prepare('inspection_create'));
  const failed = await send(
    prepare('inspection_approve', original.result.id, { status: 'failed' }),
  );
  const failedSnapshot = row(failed.result.id);
  updateTemplate(template, {
    name: 'Current template has changed',
    is_final: false,
    mandatory: false,
    checklist: [
      {
        key: 'replacement',
        label: 'Current replacement definition',
        required: true,
      },
    ],
  });
  const reinspection = prepare('inspection_create', null, {
    predecessor_id: failed.result.id,
  });
  const rivalReinspection = prepare('inspection_create', null, {
    predecessor_id: failed.result.id,
  });
  const reinspected = await send(reinspection);
  assert.deepEqual(
    reinspected.result.record.template_snapshot,
    failedSnapshot.template_snapshot,
  );
  assert.equal(reinspected.result.record.is_final, true);
  assert.equal(reinspected.result.record.mandatory, true);
  assert.deepEqual(row(failed.result.id), failedSnapshot);
  const leafState = snapshot();
  rejects(rpc(rivalReinspection));
  assert.deepEqual(snapshot(), leafState);
  assert.equal(
    context().choices.predecessors.some((x) => x.proof.id === failed.result.id),
    false,
  );
  passed(
    'reinspection binds the latest failed leaf and inherits its exact frozen checklist and flags despite a changed active template',
  );

  const savedBeforeInactive = prepare('inspection_save', reinspected.result.id);
  const approveBeforeInactive = await make('inspection_approve');
  updateTemplate(template, { active: false });
  assert.equal(
    context().choices.templates.some((x) => x.proof.id === template),
    false,
  );
  await send(savedBeforeInactive);
  await send(approveBeforeInactive);
  const inactiveCreation = prepare('inspection_create', null, {
    template_id: otherTemplate,
  });
  inactiveCreation.values.template_id = template;
  rejects(rpc(inactiveCreation), '22023');
  updateTemplate(template, { active: true });
  passed(
    'saved inspection save and approval remain independent of current template activity while new creation still requires an active matched template',
  );

  const blank = prepare('inspection_create', null, {
    notes: '',
    inspection_date: '',
    area_id: '',
    work_package_id: '',
    project_id: project.toUpperCase(),
    template_id: template.toUpperCase(),
    inspector_id: owner.toUpperCase(),
  });
  const blankResult = await send(blank);
  assert.equal(blankResult.result.record.notes, '');
  assert.equal(
    blankResult.result.record.inspection_date,
    run('select current_date'),
  );
  assert.equal(blankResult.result.record.area_id, null);
  assert.equal(blankResult.result.record.work_package_id, null);
  assert.equal(blankResult.result.record.project_id, project);
  assert.equal(blankResult.values.project_id, project.toUpperCase());
  const retained = await send(
    prepare('inspection_create', null, {
      notes: '  Keep saved inspection notes  ',
      inspection_date: '2099-12-31',
    }),
  );
  const blankSave = prepare('inspection_save', retained.result.id, {
    notes: '',
  });
  blankSave.values.results.forEach((x) => {
    x.note = '';
  });
  const kept = await send(blankSave);
  assert.equal(kept.result.record.notes, '  Keep saved inspection notes  ');
  assert.equal(kept.result.record.inspection_date, '2099-12-31');
  assert.ok(kept.result.record.checklist.every((x) => x.note === ''));
  const blankApprove = prepare('inspection_approve', retained.result.id, {
    notes: '',
  });
  const keptApprove = await send(blankApprove);
  assert.equal(
    keptApprove.result.record.document_snapshot.notes,
    retained.result.record.notes,
  );
  passed(
    'blank raw dates and notes preserve canonical delivery defaults or saved values and UUID casing never rewrites the immutable original',
  );

  const paddedName = '  ' + '😀'.repeat(200) + '  ',
    paddedLabel = '  ' + '😀'.repeat(300) + '  ';
  const unicodeTemplate = configure('inspection_templates', {
    name: paddedName,
    checklist: [{ key: 'unicode', label: paddedLabel, required: true }],
  });
  const unicode = await send(
    prepare('inspection_create', null, {
      template_id: unicodeTemplate,
      notes: '😀'.repeat(10000),
    }),
  );
  const unicodeSave = prepare('inspection_save', unicode.result.id, {
    notes: '',
    results: [{ key: 'unicode', result: 'pass', note: '😀'.repeat(3000) }],
  });
  const unicodeSaved = await send(unicodeSave);
  assert.equal(unicodeSaved.result.record.template_snapshot.name, paddedName);
  assert.equal(unicodeSaved.result.record.checklist[0].label, paddedLabel);
  assert.equal(Array.from(unicodeSaved.result.record.notes).length, 10000);
  assert.equal(
    Array.from(unicodeSaved.result.record.checklist[0].note).length,
    3000,
  );
  const tooManyCharacters = prepare('inspection_save', unicode.result.id);
  tooManyCharacters.values.results[0].note += 'x';
  const unicodeBefore = snapshot();
  rejects(rpc(tooManyCharacters), '22023');
  assert.deepEqual(snapshot(), unicodeBefore);
  passed(
    'PostgreSQL codepoint limits accept padded two-hundred-character names three-hundred-character labels and full astral-character note limits',
  );

  const budgetTemplate = configure('inspection_templates', {
    name: 'Canonical input budget',
    checklist: Array.from({ length: 7 }, (_, n) => ({
      key: 'item_' + n,
      label: 'Budget item ' + n,
      required: true,
    })),
  });
  const budgetCreated = await send(
    prepare('inspection_create', null, {
      template_id: budgetTemplate,
      notes: '',
    }),
  );
  const budget = prepare('inspection_save', budgetCreated.result.id, {
    notes: '😀'.repeat(10000),
    results: Array.from({ length: 7 }, (_, n) => ({
      key: 'item_' + n,
      result: 'pass',
      note: n < 4 ? '😀'.repeat(3000) : '',
    })),
  });
  const canonicalInput = commands.operationInspectionCanonicalInput({
    operation: budget.operation,
    projectId: project,
    target: budget.target,
    values: budget.values,
  });
  assert.equal(
    commands.operationInspectionJsonbBytes(canonicalInput),
    Number(run(`select octet_length(${value(canonicalInput)}::text)`)),
  );
  assert.ok(commands.operationInspectionJsonbBytes(canonicalInput) < 100000);
  await send(budget);
  const excess = prepare('inspection_save', budgetCreated.result.id);
  excess.values.results.forEach((x) => {
    x.note = '😀'.repeat(3000);
  });
  assert.ok(
    commands.operationInspectionOriginalSchema.safeParse({
      operation: excess.operation,
      projectId: project,
      target: excess.target,
      values: excess.values,
    }).success,
  );
  const budgetBefore = snapshot();
  assert.equal(json(rpc(excess, true)), null);
  rejects(rpc(excess), '22023');
  assert.deepEqual(snapshot(), budgetBefore);
  passed(
    'the canonical JSONB envelope is measured independently from raw retention and accepts large valid input while rejecting over one hundred thousand bytes atomically',
  );

  const invalid = await make('inspection_save');
  for (const mutate of [
    (x) => {
      x.values.results = [];
    },
    (x) => {
      x.values.results = [x.values.results[0], x.values.results[0]];
    },
    (x) => {
      x.values.results[0].key = 'forged';
    },
    (x) => {
      x.values.results[0].result = 'unfinished';
    },
    (x) => {
      x.values.results[0].note = 'x'.repeat(3001);
    },
    (x) => {
      x.values.notes = 'x'.repeat(10001);
    },
    (x) => {
      x.target.version = 2147483647;
    },
    (x) => {
      x.values.extra = 'surplus';
    },
    (x) => {
      x.target.selection = {};
    },
  ]) {
    const candidate = structuredClone(invalid);
    candidate.key = randomUUID();
    mutate(candidate);
    const before = snapshot();
    rejects(rpc(candidate), '22023|23514');
    assert.deepEqual(snapshot(), before);
  }
  const unfinishedCreation = prepare('inspection_create');
  for (const mutate of [
    (x) => {
      x.values.inspection_date = '2026-';
    },
    (x) => {
      x.values.inspection_date = '2026-02-30';
    },
    (x) => {
      x.values.template_id = '';
    },
    (x) => {
      x.values.inspector_id = '';
    },
    (x) => {
      x.values.project_id = randomUUID();
    },
    (x) => {
      x.values.area_id = randomUUID();
    },
  ]) {
    const candidate = structuredClone(unfinishedCreation);
    candidate.key = randomUUID();
    mutate(candidate);
    const before = snapshot();
    assert.equal(json(rpc(candidate, true)), null);
    rejects(rpc(candidate), '22023|22008');
    assert.deepEqual(snapshot(), before);
  }
  passed(
    'unfinished malformed surplus foreign and overflow inputs cannot reserve originals or mutate physical inspection state',
  );

  for (const decision of ['passed', 'failed', 'requires_rework']) {
    const candidate = await make('inspection_approve');
    candidate.values.status = decision;
    candidate.values.results[0].result = 'not_checked';
    const before = snapshot();
    rejects(rpc(candidate), '23514');
    assert.deepEqual(snapshot(), before);
  }
  const mixedTemplate = configure('inspection_templates', {
    name: 'Required and optional decisions',
    checklist: [
      { key: 'required', label: 'Required', required: true },
      { key: 'optional', label: 'Optional', required: false },
    ],
  });
  const mixed = await send(
    prepare('inspection_create', null, { template_id: mixedTemplate }),
  );
  const cannotPass = prepare('inspection_approve', mixed.result.id);
  cannotPass.values.results[1].result = 'fail';
  rejects(rpc(cannotPass), '23514');
  const reordered = prepare('inspection_save', mixed.result.id);
  reordered.values.results.reverse();
  const orderedResult = await send(reordered);
  assert.deepEqual(
    orderedResult.result.record.checklist.map((x) => x.key),
    ['required', 'optional'],
  );
  const decided = await send(
    prepare('inspection_approve', mixed.result.id, {
      status: 'requires_rework',
      results: [
        { key: 'optional', result: 'na', note: '' },
        { key: 'required', result: 'pass', note: '' },
      ],
    }),
  );
  assert.equal(decided.result.status, 'requires_rework');
  rejects(
    `select public.operations_inspection(${literal(org)},'save',${value({
      id: decided.result.id,
      version: decided.result.version,
      results: [
        { key: 'required', result: 'pass' },
        { key: 'optional', result: 'na' },
      ],
    })})`,
  );
  passed(
    'all approval decisions require completed required answers passed rejects optional failures and canonical frozen order and final immutability are preserved',
  );

  for (const action of [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]) {
    const candidate = await make(action),
      before = snapshot();
    run(
      "create function public.test_inspection_receipt_failure() returns trigger language plpgsql as $$begin raise exception 'TEST_INSPECTION_RECEIPT_FAILURE' using errcode='P0001';end$$;create trigger zz_inspection_receipt_failure before update on private.operation_inspection_receipts for each row execute function public.test_inspection_receipt_failure()",
    );
    rejects(rpc(candidate), 'P0001');
    run(
      'drop trigger zz_inspection_receipt_failure on private.operation_inspection_receipts;drop function public.test_inspection_receipt_failure()',
    );
    assert.deepEqual(snapshot(), before);
    assert.equal(json(rpc(candidate, true)), null);
  }
  passed(
    'receipt completion failures roll back inspection rows numbering events private epochs and original reservations in the same transaction',
  );
  for (const action of [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]) {
    const candidate = await make(action),
      before = snapshot();
    run(
      "create function public.test_inspection_effect_corruption() returns trigger language plpgsql as $$begin new.notes='Unexpected canonical rewrite';return new;end$$;create trigger zz_inspection_effect_corruption before insert or update on public.project_inspections for each row execute function public.test_inspection_effect_corruption()",
    );
    rejects(rpc(candidate));
    run(
      'drop trigger zz_inspection_effect_corruption on public.project_inspections;drop function public.test_inspection_effect_corruption()',
    );
    assert.deepEqual(snapshot(), before);
  }
  const wrongDocument = await make('inspection_approve'),
    documentBefore = snapshot();
  run(
    "create function public.test_inspection_document_corruption() returns trigger language plpgsql as $$begin if new.document_snapshot is not null then new.document_snapshot=jsonb_set(new.document_snapshot,'{inspector}',to_jsonb('Unexpected inspector'::text));end if;return new;end$$;create trigger zz_inspection_document_corruption before update on public.project_inspections for each row execute function public.test_inspection_document_corruption()",
  );
  rejects(rpc(wrongDocument));
  run(
    'drop trigger zz_inspection_document_corruption on public.project_inspections;drop function public.test_inspection_document_corruption()',
  );
  assert.deepEqual(snapshot(), documentBefore);
  passed(
    'unexpected canonical physical fields or frozen approval document inputs cannot produce a synthetic retained acknowledgment',
  );

  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = randomUUID();
  run(
    `begin;insert into auth.users(id,email) values(${literal(member)},'retained-inspection@example.test');insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},${literal(member)},'active');insert into public.roles(id,organization_id,key,name) values(${literal(memberRole)},${literal(org)},'retained_inspection','Retained inspection');insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in ('inspection.view','inspection.create','inspection.approve','execution.view');insert into public.membership_roles(organization_id,membership_id,role_id) select ${literal(org)},id,${literal(memberRole)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};insert into public.project_execution_members(organization_id,project_id,user_id) values(${literal(org)},${literal(project)},${literal(member)});commit;`,
  );
  const grants = (keys, enabled) =>
    enabled
      ? `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in (${keys.map(literal).join(',')}) on conflict do nothing`
      : `delete from public.role_permissions where role_id=${literal(memberRole)} and permission_id in(select id from public.permissions where key in (${keys.map(literal).join(',')}))`;
  const memberContext = context(member);
  assert.equal(memberContext.choices.areas, null);
  assert.deepEqual(
    memberContext.choices.inspectors.map((x) => x.proof.id),
    [member],
  );
  assert.deepEqual(
    context().choices.inspectors.map((x) => x.proof.id),
    [owner],
  );
  const memberCreation = prepare('inspection_create', null, {}, member),
    memberReceipt = await send(memberCreation, member),
    pendingMember = prepare('inspection_create', null, {}, member);
  const ownerSelections = prepare('inspection_create');
  const substituted = structuredClone(memberCreation);
  substituted.key = randomUUID();
  substituted.target.selection.inspector =
    ownerSelections.target.selection.inspector;
  substituted.values.inspector_id = owner;
  rejects(rpc(substituted), '40001', member);
  run(
    grants(
      ['inspection.create', 'inspection.approve', 'execution.view'],
      false,
    ),
  );
  const readOnly = context(member);
  await interoperable(readOnly, memberReceipt, memberCreation, member);
  assert.equal(readOnly.access.submit, false);
  assert.equal(readOnly.access.view, true);
  assert.equal(readOnly.choices.packages, null);
  assert.deepEqual(readOnly.choices.inspectors, []);
  const readOnlyState = snapshot();
  assert.deepEqual(json(rpc(memberCreation, true), member), memberReceipt);
  assert.deepEqual(json(rpc(memberCreation), member), memberReceipt);
  assert.deepEqual(snapshot(), readOnlyState);
  rejects(rpc(pendingMember), '40001', member);
  run(grants(['inspection.view'], false));
  rejects(rpc(memberCreation, true), '42501', member);
  run(
    grants(
      [
        'inspection.view',
        'inspection.create',
        'inspection.approve',
        'execution.view',
      ],
      true,
    ),
  );
  rejects(rpc(pendingMember), '40001', member);
  assert.equal(json(rpc(memberCreation, true)), null);
  passed(
    'current formal read authority recovers only the original actor receipt after write and execution access loss while directories preserve their actual RLS boundaries',
  );

  const peerInspection = canonical('create', {
    project_id: project,
    template_id: template,
    inspector_id: member,
    notes: 'Saved peer inspector',
  });
  const peerForApproval = canonical('create', {
    project_id: project,
    template_id: template,
    inspector_id: member,
    notes: 'Saved peer approval',
  });
  const savedPeer = prepare('inspection_save', peerInspection),
    approvedPeer = prepare('inspection_approve', peerForApproval);
  run(
    `update public.profiles set status='suspended' where id=${literal(member)}`,
  );
  await send(savedPeer);
  await send(approvedPeer);
  run(`update public.profiles set status='active' where id=${literal(member)}`);
  const hiddenRecord = canonical('create', {
    project_id: project,
    template_id: template,
    inspector_id: member,
  });
  const hiddenLabel = 'Undisclosed peer ' + randomUUID();
  run(
    `update public.profiles set full_name=${literal(hiddenLabel)} where id=${literal(member)}`,
  );
  const hidden = prepare('inspection_approve', hiddenRecord);
  assert.equal(
    JSON.stringify(hidden.originalContext).includes(hiddenLabel),
    false,
  );
  assert.equal(JSON.stringify(hidden.source).includes(hiddenLabel), false);
  assert.deepEqual(Object.keys(hidden.source.documentCommitment).sort(), [
    'sha256',
    'version',
  ]);
  const revealed = await send(hidden);
  assert.equal(revealed.result.record.document_snapshot.inspector, hiddenLabel);
  assert.equal(
    JSON.parse(revealed.result.documentWitness.inputsText).inspector,
    hiddenLabel,
  );
  passed(
    'saved action authority ignores peer inspector eligibility and exposes hidden canonical profile and header inputs only with the approved document witness',
  );
  const readiness = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'plan',(select jsonb_build_array(gate_generation,gate_version) from private.operation_plan_project_sources where organization_id=${literal(org)} and project_id=${literal(project)}),
    'handover',(select jsonb_build_array(generation,version) from private.operation_handover_project_sources where organization_id=${literal(org)} and project_id=${literal(project)}),
    'feed',(select to_jsonb(x) from private.mobile_project_feed_heads x where organization_id=${literal(org)} and project_id=${literal(project)}))`),
    );
  const beforeReadiness = readiness();
  const readinessCreation = await send(prepare('inspection_create'));
  const createdReadiness = readiness();
  for (const key of ['plan', 'handover', 'feed'])
    assert.notDeepEqual(createdReadiness[key], beforeReadiness[key]);
  await send(prepare('inspection_save', readinessCreation.result.id));
  const savedReadiness = readiness();
  for (const key of ['plan', 'handover', 'feed'])
    assert.notDeepEqual(savedReadiness[key], createdReadiness[key]);
  await send(prepare('inspection_approve', readinessCreation.result.id));
  const approvedReadiness = readiness();
  for (const key of ['plan', 'handover', 'feed'])
    assert.notDeepEqual(approvedReadiness[key], savedReadiness[key]);
  passed(
    'every canonical inspection mutation still invalidates existing plan handover readiness and scoped project feeds without mutating their physical records',
  );

  const outcome = (result, code) => {
    if (code) {
      assert.notEqual(result.code, 0, result.output);
      assert.match(result.error, new RegExp(code));
    } else assert.equal(result.code, 0, result.error);
    assert.doesNotMatch(result.error, /40P01:/);
  };
  const resultOf = (result) =>
    JSON.parse(
      result.output.split(/\r?\n/).find((line) => line.startsWith('{')),
    );
  for (const action of [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]) {
    const candidate = await make(action),
      before = snapshot(),
      holder = session(rpc(candidate), action + ' original first', owner, true);
    await holder.ready();
    assert.equal(json(rpc(candidate, true)), null);
    assert.deepEqual(snapshot(), before);
    const follower = session(
      rpc(candidate),
      action + ' exact original follower',
    );
    await waiting(follower, holder);
    holder.finish('commit');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b);
    assert.deepEqual(resultOf(a), resultOf(b));
    assert.equal(snapshot().events, before.events + 1);
    await interoperable(context(), resultOf(b), candidate);
    competingCases++;
  }
  passed(
    'same original concurrent deliveries share one canonical effect while receipt lookup remains nonblocking before commit',
  );
  for (const action of [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]) {
    const candidate = await make(action),
      changed = structuredClone(candidate);
    changed.values.notes += ' substituted';
    const before = snapshot(),
      holder = session(
        rpc(candidate),
        action + ' original identity holder',
        owner,
        true,
      );
    await holder.ready();
    const follower = session(
      rpc(changed),
      action + ' conflicting original follower',
    );
    await waiting(follower, holder);
    holder.finish('commit');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b, '40001');
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(rpc(candidate, true)), resultOf(a));
    rejects(rpc(changed, true));
    competingCases++;
  }
  passed(
    'concurrent reuse of a submission identity cannot substitute the exact raw inspection original',
  );
  for (const action of [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]) {
    const candidate = await make(action),
      before = snapshot(),
      holder = session(
        rpc(candidate),
        action + ' rolled back first',
        owner,
        true,
      );
    await holder.ready();
    const follower = session(
      rpc(candidate),
      action + ' after rollback follower',
    );
    await waiting(follower, holder);
    holder.finish('rollback');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b);
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(rpc(candidate, true)), resultOf(b));
    if (action === 'inspection_create')
      assert.notEqual(resultOf(a).result.id, resultOf(b).result.id);
    await interoperable(context(), resultOf(b), candidate);
    competingCases++;
  }
  passed(
    'rolled back first deliveries leave no phantom reservation and one waiting original commits exactly once',
  );
  for (const [firstAction, nextAction] of [
    ['inspection_save', 'inspection_save'],
    ['inspection_save', 'inspection_approve'],
    ['inspection_approve', 'inspection_save'],
    ['inspection_approve', 'inspection_approve'],
  ]) {
    const fresh = await send(prepare('inspection_create')),
      first = prepare(firstAction, fresh.result.id),
      second = prepare(nextAction, fresh.result.id);
    const holder = session(
      rpc(first),
      firstAction + ' record holder',
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(second),
      nextAction + ' stale record follower',
    );
    await waiting(follower, holder);
    holder.finish('commit');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b, '40001');
    assert.equal(row(fresh.result.id).version, 2);
    assert.equal(json(rpc(second, true)), null);
    competingCases++;
  }
  const independentA = prepare('inspection_create'),
    independentB = prepare('inspection_create');
  const independentHolder = session(
    rpc(independentA),
    'independent inspection holder',
    owner,
    true,
  );
  await independentHolder.ready();
  const independentFollower = session(
    rpc(independentB),
    'independent inspection follower',
  );
  await waiting(independentFollower, independentHolder);
  independentHolder.finish('commit');
  const independentResults = await Promise.all([
    independentHolder.done,
    independentFollower.done,
  ]);
  independentResults.forEach((x) => outcome(x));
  assert.notEqual(
    resultOf(independentResults[0]).result.id,
    resultOf(independentResults[1]).result.id,
  );
  competingCases++;
  const concurrentLeafStart = await send(prepare('inspection_create'));
  const concurrentLeaf = await send(
    prepare('inspection_approve', concurrentLeafStart.result.id, {
      status: 'requires_rework',
    }),
  );
  const leafA = prepare('inspection_create', null, {
      predecessor_id: concurrentLeaf.result.id,
    }),
    leafB = prepare('inspection_create', null, {
      predecessor_id: concurrentLeaf.result.id,
    });
  const leafHolder = session(
    rpc(leafA),
    'latest failed leaf holder',
    owner,
    true,
  );
  await leafHolder.ready();
  const leafFollower = session(rpc(leafB), 'latest failed leaf follower');
  await waiting(leafFollower, leafHolder);
  leafHolder.finish('commit');
  const leafResults = await Promise.all([leafHolder.done, leafFollower.done]);
  outcome(leafResults[0]);
  outcome(leafResults[1], '40001');
  competingCases++;
  passed(
    'competing independent creations remain eligible while same-record changes and two children of one failed predecessor reject stale review',
  );

  const competingCanonical = async (
    candidate,
    statement,
    finish,
    code,
    label,
  ) => {
    const holder = session(
      statement,
      label + ' authoritative holder',
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(candidate),
      label + ' retained follower',
      candidate.source.actorId,
    );
    await waiting(follower, holder);
    holder.finish(finish);
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b, code);
    if (!code)
      await interoperable(
        context(candidate.source.actorId),
        resultOf(b),
        candidate,
        candidate.source.actorId,
      );
    else
      assert.equal(json(rpc(candidate, true), candidate.source.actorId), null);
    competingCases++;
  };
  await competingCanonical(
    prepare('inspection_create'),
    `select public.operations_inspection(${literal(org)},'create',${value({ project_id: project, template_id: template, inspector_id: owner })})`,
    'commit',
    null,
    'unrelated canonical inspection insert',
  );
  const otherVersion = Number(
    run(
      `select version from public.inspection_templates where id=${literal(otherTemplate)}`,
    ),
  );
  await competingCanonical(
    prepare('inspection_create'),
    `select public.operations_save(${literal(org)},'inspection_templates',${value({ id: otherTemplate, version: otherVersion, name: 'Unselected concurrent template edit' })})`,
    'commit',
    null,
    'unselected canonical template change',
  );
  for (const finish of ['commit', 'rollback']) {
    const candidate = prepare('inspection_create'),
      version = Number(
        run(
          `select version from public.inspection_templates where id=${literal(template)}`,
        ),
      );
    await competingCanonical(
      candidate,
      `select public.operations_save(${literal(org)},'inspection_templates',${value({ id: template, version, name: 'Selected concurrent template ' + finish })})`,
      finish,
      finish === 'commit' ? '40001' : null,
      'selected canonical template ' + finish,
    );
    const packageCandidate = prepare('inspection_create', null, {
        work_package_id: otherPackage,
      }),
      packageVersion = Number(
        run(
          `select version from public.work_packages where id=${literal(otherPackage)}`,
        ),
      );
    await competingCanonical(
      packageCandidate,
      `select public.operations_save(${literal(org)},'work_packages',${value({ id: otherPackage, version: packageVersion, name: 'Selected concurrent package ' + finish })})`,
      finish,
      finish === 'commit' ? '40001' : null,
      'selected canonical package ' + finish,
    );
    const inspectorCandidate = prepare('inspection_create');
    await competingCanonical(
      inspectorCandidate,
      `reset role;select 1 from public.organizations where id=${literal(org)} for update;update public.profiles set full_name=${literal('Concurrent selected inspector ' + finish)} where id=${literal(owner)}`,
      finish,
      finish === 'commit' ? '40001' : null,
      'selected inspector label ' + finish,
    );
    const documentCandidate = await make('inspection_approve');
    await competingCanonical(
      documentCandidate,
      `reset role;select 1 from public.organizations where id=${literal(org)} for update;update public.organization_quotation_settings set branding=branding||jsonb_build_object('phone',${literal('Concurrent hidden phone ' + finish)}) where organization_id=${literal(org)}`,
      finish,
      finish === 'commit' ? '40001' : null,
      'hidden canonical document input ' + finish,
    );
  }
  const permissionCandidate = await make('inspection_approve', member);
  await competingCanonical(
    permissionCandidate,
    `reset role;select 1 from public.organizations where id=${literal(org)} for update;${grants(['inspection.approve'], false)}`,
    'commit',
    '40001',
    'current approval permission revoked',
  );
  run(grants(['inspection.approve'], true));
  const readCandidate = await make('inspection_save', member);
  const readHolder = session(
    `reset role;select 1 from public.organizations where id=${literal(org)} for update;${grants(['inspection.view'], false)}`,
    'current inspection read holder',
    owner,
    true,
  );
  await readHolder.ready();
  const readFollower = session(
    rpc(readCandidate),
    'current inspection read follower',
    member,
  );
  await waiting(readFollower, readHolder);
  readHolder.finish('commit');
  const readResults = await Promise.all([readHolder.done, readFollower.done]);
  outcome(readResults[0]);
  outcome(readResults[1], '42501');
  run(grants(['inspection.view'], true));
  competingCases++;
  passed(
    'selected reference document and permission changes serialize with canonical writers while unrelated mutations preserve independent original proofs',
  );

  for (const lockKind of ['inspection', 'template', 'profile', 'branding']) {
    const candidate =
      lockKind === 'inspection' || lockKind === 'branding'
        ? await make('inspection_approve')
        : prepare('inspection_create');
    const lock =
      lockKind === 'inspection'
        ? `select id from public.project_inspections where id=${literal(candidate.target.inspectionId)} for update`
        : lockKind === 'template'
          ? `select id from public.inspection_templates where id=${literal(template)} for update`
          : lockKind === 'profile'
            ? `select id from public.profiles where id=${literal(owner)} for update`
            : `select organization_id from public.organization_quotation_settings where organization_id=${literal(org)} for update`;
    const holder = session(
      'reset role;' + lock,
      lockKind + ' legacy row-first holder',
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(candidate),
      lockKind + ' inverse row-lock follower',
    );
    const failure = await follower.done;
    outcome(failure, '40001');
    holder.assertOpen();
    holder.finish('rollback');
    outcome(await holder.done);
    assert.equal(json(rpc(candidate, true)), null);
    await send(candidate);
    competingCases++;
  }
  passed(
    'legacy row-first inspection template profile and branding locks hold originals safely without deadlock or speculative writes',
  );

  const actorLabel = run(
      `select full_name from public.profiles where id=${literal(owner)}`,
    ),
    labelAba = prepare('inspection_create');
  run(
    `begin;update public.profiles set full_name='Transient inspector label' where id=${literal(owner)};update public.profiles set full_name=${literal(actorLabel)} where id=${literal(owner)};commit;`,
  );
  const abaBefore = snapshot();
  rejects(rpc(labelAba));
  assert.deepEqual(snapshot(), abaBefore);
  const approvalAba = await make('inspection_approve');
  run(
    `begin;update public.profiles set full_name='Transient document inspector label' where id=${literal(owner)};update public.profiles set full_name=${literal(actorLabel)} where id=${literal(owner)};commit;`,
  );
  rejects(rpc(approvalAba));
  const rolloverId = (await send(prepare('inspection_create'))).result.id;
  run(
    `update private.operation_inspection_sources set version=2147483647 where organization_id=${literal(org)} and kind='record' and id=${literal(rolloverId)}`,
  );
  const rollover = prepare('inspection_save', rolloverId),
    oldGeneration = rollover.target.context.split(':')[0];
  await send(rollover);
  assert.notEqual(
    prepare('inspection_save', rolloverId).target.context.split(':')[0],
    oldGeneration,
  );
  assert.deepEqual(json(rpc(rollover, true)).target, rollover.target);
  const leafAbaStart = await send(prepare('inspection_create')),
    leafAbaFailed = await send(
      prepare('inspection_approve', leafAbaStart.result.id, {
        status: 'failed',
      }),
    );
  const leafAba = prepare('inspection_create', null, {
    predecessor_id: leafAbaFailed.result.id,
  });
  const removedChild = canonical('create', {
    project_id: project,
    template_id: template,
    inspector_id: owner,
    predecessor_id: leafAbaFailed.result.id,
  });
  run(
    `begin;alter table public.project_inspections disable trigger operations_history;delete from public.project_inspections where id=${literal(removedChild)};alter table public.project_inspections enable trigger operations_history;commit;`,
  );
  assert.equal(
    context().choices.predecessors.some(
      (x) => x.proof.id === leafAbaFailed.result.id,
    ),
    true,
  );
  rejects(rpc(leafAba));
  passed(
    'selected label and latest-leaf ABA changes and epoch rollover invalidate old review without erasing completed original receipts',
  );

  const capacitySource = prepare('inspection_create'),
    capacityBefore = snapshot();
  const capacityContext = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into public.project_inspections(organization_id,project_id,template_id,number,inspector_id,is_final,mandatory,template_snapshot,checklist)
    select ${literal(org)},${literal(project)},${literal(template)},'INSPECTION-CAPACITY-'||n,${literal(owner)},t.is_final,t.mandatory,to_jsonb(t)-'organization_id'-'created_by',
      (select jsonb_agg(x||jsonb_build_object('result','not_checked','note','')) from jsonb_array_elements(t.checklist)x)
    from public.inspection_templates t cross join generate_series(1,501)n where t.id=${literal(template)};
    select public.operation_inspection_context(${literal(org)},${literal(project)});rollback;`),
  );
  assert.equal(capacityContext.access.complete, false);
  await interoperable(capacityContext);
  assert.deepEqual(snapshot(), capacityBefore);
  const bytesContext = JSON.parse(
    run(
      `begin;set local request.jwt.claim.sub=${literal(owner)};update public.inspection_templates set name=repeat(' ',1048577)||'Unselected oversized padding' where id=${literal(otherTemplate)};select public.operation_inspection_context(${literal(org)},${literal(project)});rollback;`,
    ),
  );
  assert.equal(bytesContext.access.complete, false);
  await interoperable(bytesContext);
  assert.deepEqual(snapshot(), capacityBefore);
  const choiceContext = JSON.parse(
    run(
      `begin;set local request.jwt.claim.sub=${literal(owner)};insert into public.inspection_templates(organization_id,name,checklist) select ${literal(org)},'Inspection choice capacity '||n,'[{"key":"capacity","label":"Capacity","required":false}]'::jsonb from generate_series(1,501)n;select public.operation_inspection_context(${literal(org)},${literal(project)});rollback;`,
    ),
  );
  assert.equal(choiceContext.access.complete, false);
  await interoperable(choiceContext);
  assert.deepEqual(snapshot(), capacityBefore);
  await send(capacitySource);
  passed(
    'complete record selector and aggregate byte caps fail closed without truncated authority or invalidating otherwise unchanged selected originals',
  );

  const removed = prepare('inspection_create'),
    removedReceipt = await send(removed);
  run(
    `begin;alter table public.project_inspections disable trigger operations_history;delete from public.project_inspections where id=${literal(removedReceipt.result.id)};alter table public.project_inspections enable trigger operations_history;commit;`,
  );
  const removedBefore = snapshot();
  assert.deepEqual(json(rpc(removed, true)), removedReceipt);
  assert.deepEqual(json(rpc(removed)), removedReceipt);
  assert.deepEqual(snapshot(), removedBefore);
  rejects(
    `update private.operation_inspection_receipts set receipt='{}' where organization_id=${literal(org)}`,
    '42501',
  );
  rejects(
    `reset role;update private.operation_inspection_receipts set receipt='{}' where organization_id=${literal(org)}`,
    '40001',
  );
  rejects(
    `reset role;delete from private.operation_inspection_receipts where organization_id=${literal(org)}`,
    '40001',
  );
  rejects(
    `update private.operation_inspection_sources set version=1 where organization_id=${literal(org)}`,
    '42501',
  );
  rejects(rpc(removed, true, randomUUID()), '42501');
  rejects('reset role;set local role anon;' + rpc(removed, true), '42501');
  assert.equal(json(rpc(removed, true), member), null);
  const resetProof = JSON.parse(
    run(
      `begin;truncate private.operation_inspection_sources;set local request.jwt.claim.sub=${literal(owner)};set local role authenticated;${rpc(removed, true)};rollback;`,
    ),
  );
  assert.deepEqual(resetProof, removedReceipt);
  assert.equal(
    run(
      `select array['private.operation_inspection_sources'::regclass,'private.operation_inspection_receipts'::regclass]<@private.test_reset_targets()`,
    ),
    't',
  );
  assert.equal(
    run(
      `select count(*) from public.projects p where not exists(select 1 from private.operation_inspection_sources s where s.organization_id=p.organization_id and s.kind='project' and s.id=p.id)`,
    ),
    '0',
  );
  assert.equal(
    run(
      `select count(*) from public.inspection_templates t where not exists(select 1 from private.operation_inspection_company_sources s where s.organization_id=t.organization_id and s.kind='template' and s.id=t.id)`,
    ),
    '0',
  );
  assert.equal(
    run(
      `select count(*) from private.mobile_project_feed_dependencies where relation in ('private.operation_inspection_global'::regclass,'private.operation_inspection_company_sources'::regclass,'private.operation_inspection_sources'::regclass,'private.operation_inspection_receipts'::regclass)`,
    ),
    '4',
  );
  passed(
    'original recovery survives physical record removal and source reset while backfill future inserts private proof mutation anonymous and cross-company paths remain guarded',
  );
  assert.equal(
    run(
      `select 'private.operation_inspection_company_sources'::regclass=any(private.test_reset_targets())`,
    ),
    'f',
  );
  const nearBudgetBefore = snapshot();
  // This fixture processes the full padded source. Let PostgreSQL cancel
  // the statement before the client deadline so the backend can roll back.
  const nearBudget = JSON.parse(
    run(
      `begin;set local statement_timeout='270s';set local request.jwt.claim.sub=${literal(owner)};
    create temporary table inspection_budget_evidence(payload jsonb) on commit drop;
    do $budget_fixture$ declare big_template uuid;big_project uuid;inspection uuid;c jsonb;r jsonb;target jsonb;raw jsonb;receipt jsonb;submission uuid=gen_random_uuid();begin
      big_template=public.operations_save(${literal(org)},'inspection_templates','{"name":"Near-budget historical template","checklist":[{"key":"near_budget","label":"Near-budget checkpoint","required":true}]}'::jsonb);
      update public.inspection_templates set name=repeat(' ',450000)||'Near-budget historical template' where id=big_template;
      insert into public.projects(organization_id,customer_id,name,code,assigned_user_id)
        select ${literal(org)},customer_id,'Near-budget retained inspection','NEAR-BUDGET-INSPECTION',${literal(owner)} from public.projects where id=${literal(project)} returning id into big_project;
      inspection=public.operations_inspection(${literal(org)},'create',jsonb_build_object('project_id',big_project,'template_id',big_template,'inspector_id',${literal(owner)}));
      c=public.operation_inspection_context(${literal(org)},big_project);
      if c->'access'->'complete' is distinct from 'true'::jsonb or octet_length(c::text)<=900000 or octet_length(c::text)>1048576 then raise exception 'The near-budget inspection context must remain complete';end if;
      select x into r from jsonb_array_elements(c->'records')x where x->'record'->>'id'=inspection::text;
      target=r->'save'->'target';raw='{"notes":"","results":[{"key":"near_budget","result":"pass","note":""}]}'::jsonb;
      receipt=public.operation_inspection_commit(${literal(org)},big_project,'inspection_save',target,raw,submission);
      insert into inspection_budget_evidence values(jsonb_build_object('scenario','near_budget_physical_padding','rolledBackFixture',true,'org',${literal(org)},'project',big_project,'actor',${literal(owner)},'context',c,'receipt',receipt,
        'diagnostics',jsonb_build_object('contextJsonbBytes',octet_length(c::text),'receiptJsonbBytes',octet_length(receipt::text),'rawJsonbBytes',octet_length(raw::text),'templateNameCodepoints',(select length(name) from public.inspection_templates where id=big_template),'contextByteLimit',1048576,'retainedByteLimit',2097152),
        'original',jsonb_build_object('operation','inspection_save','projectId',big_project,'target',target,'values',raw)));
    end$budget_fixture$;set constraints all immediate;select payload from inspection_budget_evidence;rollback;`,
      connection,
      300000,
    ),
  );
  const nearBudgetContext = parseOperationInspectionContext(
    nearBudget.context,
    nearBudget.org,
    nearBudget.project,
    nearBudget.actor,
  );
  const nearBudgetIdentity = {
    operation: 'inspection_save',
    projectId: nearBudget.project,
    mode: 'record',
    recordId: nearBudget.original.target.inspectionId,
  };
  const nearBudgetReview = model.reviewOperationInspection(
    nearBudgetContext,
    nearBudgetIdentity,
    nearBudget.original.values,
  );
  const nearBudgetSubmission = model.operationInspectionSubmission(
    nearBudgetIdentity,
    nearBudget.original.values,
    nearBudgetReview,
  );
  assert.deepEqual(nearBudgetSubmission.command, nearBudget.original);
  const nearBudgetReceipt = model.operationInspectionReceiptSchema.parse({
    ok: true,
    operation: nearBudget.receipt.operation,
    projectId: nearBudget.project,
    submissionId: nearBudget.receipt.submission_id,
    target: nearBudget.receipt.target,
    values: nearBudget.receipt.values,
    result: nearBudget.receipt.result,
  });
  assert.equal(
    await model.operationInspectionReceiptMatches(
      nearBudgetReceipt,
      nearBudget.original,
      nearBudgetReceipt.submissionId,
      nearBudgetSubmission.source,
    ),
    true,
  );
  evidence.push({
    ...nearBudget,
    identity: nearBudgetIdentity,
    source: nearBudgetSubmission.source,
    review: nearBudgetReview,
    originalContext: nearBudget.context,
    checkCommand: true,
  });
  exportEvidence();
  assert.deepEqual(snapshot(), nearBudgetBefore);
  passed(
    'a complete near-one-MiB physical source preserves historical padding and exact canonical effects without reconstructing or truncating its evidence',
  );
  const beforeOwnerReset = snapshot();
  const afterReset = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    create temporary table inspection_reset_evidence(payload jsonb) on commit drop;
    do $reset_fixture$ declare preview jsonb;outcome jsonb;c jsonb;target jsonb;raw jsonb;receipt jsonb;customer uuid;project uuid;submission uuid=gen_random_uuid();
      templates_before bigint;company_sources_before bigint;customers_marked bigint;
    begin
      -- The existing Owner reset intentionally preserves real-customer history.
      -- Mark only this isolated database's synthetic fixture customers through
      -- its documented TEST ONLY boundary; no immutability guard is disabled.
      update public.customers set display_name='TEST ONLY — '||display_name
        where organization_id=${literal(org)} and display_name not like 'TEST ONLY — %';
      get diagnostics customers_marked=row_count;
      select count(*) into templates_before from public.inspection_templates where organization_id=${literal(org)};
      select count(*) into company_sources_before from private.operation_inspection_company_sources where organization_id=${literal(org)};
      preview=public.owner_test_data_reset_preview(${literal(org)});
      outcome=public.owner_test_data_reset_execute(${literal(org)},'RESET '||(select name from public.organizations where id=${literal(org)}),preview->>'signature');
      if outcome->'success' is distinct from 'true'::jsonb
        or (select count(*) from public.inspection_templates where organization_id=${literal(org)})<>templates_before
        or (select count(*) from private.operation_inspection_company_sources where organization_id=${literal(org)})<company_sources_before
        then raise exception 'Owner reset must retain company inspection and template authority';end if;
      insert into public.customers(organization_id,display_name) values(${literal(org)},'TEST ONLY — After guarded inspection reset') returning id into customer;
      insert into public.projects(organization_id,customer_id,name,code,assigned_user_id) values(${literal(org)},customer,'After guarded inspection reset','AFTER-INSPECTION-RESET',${literal(owner)}) returning id into project;
      c=public.operation_inspection_context(${literal(org)},project);
      if c->'access'->'complete' is distinct from 'true'::jsonb or c->'creation'->'canCreate' is distinct from 'true'::jsonb
        then raise exception 'New project after owner reset requires complete retained company authority: %',c;end if;
      target=jsonb_build_object('inspectionId',null,'version',0,'context',c->'creation'->'context','selection',jsonb_build_object(
        'template',(select x->'proof' from jsonb_array_elements(c->'choices'->'templates')x where x->'proof'->>'id'=${literal(template)}),
        'predecessor',null,'area',null,'package',null,
        'inspector',(select x->'proof' from jsonb_array_elements(c->'choices'->'inspectors')x where x->'proof'->>'id'=${literal(owner)})));
      raw=jsonb_build_object('project_id',project,'template_id',${literal(template)},'predecessor_id','','area_id','','work_package_id','','inspector_id',${literal(owner)},'inspection_date','','notes','After guarded reset');
      receipt=public.operation_inspection_commit(${literal(org)},project,'inspection_create',target,raw,submission);
      insert into inspection_reset_evidence values(jsonb_build_object('scenario','owner_reset_future_project','rolledBackFixture',true,'org',${literal(org)},'project',project,'actor',${literal(owner)},'context',c,'receipt',receipt,
        'diagnostics',jsonb_build_object('resetSucceeded',outcome->'success','deletedRows',outcome->'deleted_rows','syntheticCustomersMarked',customers_marked,'templatesBefore',templates_before,'templatesAfter',(select count(*) from public.inspection_templates where organization_id=${literal(org)}),'companySourcesBefore',company_sources_before,'companySourcesAfter',(select count(*) from private.operation_inspection_company_sources where organization_id=${literal(org)}),'contextJsonbBytes',octet_length(c::text),'receiptJsonbBytes',octet_length(receipt::text)),
        'original',jsonb_build_object('operation','inspection_create','projectId',project,'target',target,'values',raw)));
    end$reset_fixture$;set constraints all immediate;select payload from inspection_reset_evidence;rollback;`),
  );
  const resetContext = parseOperationInspectionContext(
    afterReset.context,
    afterReset.org,
    afterReset.project,
    afterReset.actor,
  );
  const resetIdentity = {
    operation: 'inspection_create',
    projectId: afterReset.project,
    mode: 'creation',
    recordId: randomUUID(),
  };
  const resetReview = model.reviewOperationInspection(
    resetContext,
    resetIdentity,
    afterReset.original.values,
  );
  const resetSubmission = model.operationInspectionSubmission(
    resetIdentity,
    afterReset.original.values,
    resetReview,
  );
  assert.deepEqual(resetSubmission.command, afterReset.original);
  const resetReceipt = model.operationInspectionReceiptSchema.parse({
    ok: true,
    operation: afterReset.receipt.operation,
    projectId: afterReset.project,
    submissionId: afterReset.receipt.submission_id,
    target: afterReset.receipt.target,
    values: afterReset.receipt.values,
    result: afterReset.receipt.result,
  });
  assert.equal(
    await model.operationInspectionReceiptMatches(
      resetReceipt,
      afterReset.original,
      resetReceipt.submissionId,
      resetSubmission.source,
    ),
    true,
  );
  evidence.push({
    ...afterReset,
    identity: resetIdentity,
    source: resetSubmission.source,
    review: resetReview,
    originalContext: afterReset.context,
    checkCommand: true,
  });
  exportEvidence();
  assert.deepEqual(snapshot(), beforeOwnerReset);
  passed(
    'a real owner business-data reset retains company and template epochs and a new project can immediately create a canonical retained inspection',
  );
  assert.ok(competingCases >= 31);
  assert.ok(lockWaits >= 27);
  passed(
    competingCases +
      ' real competing PostgreSQL session cases including ' +
      lockWaits +
      ' observed lock waits completed without deadlocks',
  );
  exportEvidence();
} catch (error) {
  suiteFailed = true;
  throw error;
} finally {
  try {
    for (const state of children) state.child.kill('SIGTERM');
    await Promise.allSettled([...children].map((state) => state.done));
    // Only the fresh, UUID-scoped database created above may be dropped.
    assert.match(database, /^operation_inspection_[0-9a-f]{32}$/);
    run('drop database "' + database + '" with (force)', base);
  } catch (cleanupError) {
    if (!suiteFailed) throw cleanupError;
    process.stderr.write(
      'Inspection cleanup also failed: ' + String(cleanupError) + '\n',
    );
  } finally {
    rmSync(schemaDirectory, { recursive: true, force: true });
  }
}
