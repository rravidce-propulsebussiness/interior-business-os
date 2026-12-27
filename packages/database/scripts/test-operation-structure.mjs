import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'operation_structure_' + randomUUID().replaceAll('-', '');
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
const run = (sql, url = connection) => {
  const result = spawnSync(bin, args(url), {
    input: sql,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(result.stderr || String(result.error));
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
  join(tmpdir(), 'operation-structure-contract-'),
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
  const applicationName = 'structure_' + randomUUID();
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
      timeout: verifyCanonical ? 300000 : 180000,
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical)
    passed(
      'the complete canonical database regression suite accepts the additive structure migration',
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
    passed('applied structure RPC types match the generated catalog');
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
      `select public.save_commercial_entity(${literal(org)},'project_areas',${value({ project_id: project, name: 'Retained structure fixture room' })})`,
    ),
  );
  const entities = ['work_packages', 'project_milestones', 'project_tasks'];
  const actions = [
    'save_work_packages',
    'save_project_milestones',
    'save_project_tasks',
    'dependency_add',
    'dependency_remove',
  ];
  const entityOf = (action) =>
    action.startsWith('dependency_') ? 'project_tasks' : action.slice(5);
  const context = (entity, actor = owner) =>
    json(
      `select public.operation_structure_context(${literal(org)},${literal(project)},${literal(entity)})`,
      actor,
    );
  const current = (entity, id = null, actor = owner) => {
    const c = context(entity, actor);
    assert.equal(c.access.complete, true, c.reason);
    const s = [...c.creations, ...c.sources].find(
      (s) => s.target.planId === plan && s.target.recordId === id,
    );
    assert.ok(s, 'exact current structure source');
    return s;
  };
  const rpc = (c, lookup = false, organization = org, scope = project) =>
    `select public.operation_structure_${lookup ? 'receipt_read' : 'commit'}(${literal(organization)},${literal(scope)},${literal(c.operation)},${value(c.target)},${value(c.values)},${literal(c.key)})`;
  const send = (c, actor = owner) => json(rpc(c), actor);
  const raw = (operation, record = null) => {
    const common = { project_id: project, plan_id: plan };
    if (operation === 'save_work_packages')
      return {
        ...common,
        area_id: record?.area_id ?? '',
        scope_id: record?.scope_id ?? '',
        name: record?.name ?? '  Original package ' + randomUUID() + '  ',
        source_type: record?.source_type ?? 'manual',
        source_id: record?.source_id ?? '',
        scope_state: record?.scope_state ?? 'in_execution',
        weight: record?.weight ?? '1.250000',
        notes: record?.notes ?? '  Exact original package\n',
      };
    if (operation === 'save_project_milestones')
      return {
        ...common,
        name: record?.name ?? '  Original milestone ' + randomUUID() + '  ',
        description: record?.description ?? 'Exact description',
        sequence: record ? String(record.sequence) : '00042',
        owner_id: record?.owner_id ?? '',
        planned_start: record?.planned_start ?? '',
        planned_end: record?.planned_end ?? '',
        notes: record?.notes ?? '  Exact notes\n',
      };
    if (operation === 'save_project_tasks')
      return {
        ...common,
        area_id: record?.area_id ?? '',
        work_package_id: record?.work_package_id ?? '',
        milestone_id: record?.milestone_id ?? '',
        title: record?.title ?? 'Original task ' + randomUUID(),
        description: record?.description ?? '',
        assigned_to: record?.assigned_to ?? '',
        priority: record?.priority ?? 'normal',
        weight: record?.weight ?? '0.000001',
        planned_start: record?.planned_start ?? '',
        planned_end: record?.planned_end ?? '',
        notes: record?.notes ?? '',
      };
    throw Error('Use a dependency source');
  };
  const prepare = (action, id = null, actor = owner) => {
    const originalContext = context(entityOf(action), actor);
    const source = [
      ...originalContext.creations,
      ...originalContext.sources,
    ].find(
      (item) => item.target.planId === plan && item.target.recordId === id,
    );
    assert.ok(source, 'exact original source with captured choices');
    return {
      operation: action,
      target: source.target,
      values: raw(action, source.record),
      key: randomUUID(),
      source,
      originalChoices: originalContext.choices,
    };
  };
  const addTask = () => send(prepare('save_project_tasks')).result.id;
  const make = (action) => {
    if (!action.startsWith('dependency_')) return prepare(action);
    const predecessor = addTask(),
      task = addTask();
    const c = {
      operation: action,
      target: current('project_tasks', task).target,
      values: { predecessor_id: predecessor },
      key: randomUUID(),
    };
    if (action === 'dependency_remove') {
      send({ ...c, operation: 'dependency_add', key: randomUUID() });
      c.target = current('project_tasks', task).target;
    }
    const captured = context('project_tasks');
    c.source = captured.sources.find((item) => item.target.recordId === task);
    assert.ok(c.source);
    c.originalChoices = captured.choices;
    return c;
  };
  const rejects = (sql, code = '40001', actor = owner) => {
    const r = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 40000,
    });
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, new RegExp(code));
    assert.doesNotMatch(r.stderr, /40P01/);
    return r;
  };
  const snapshot = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'plans',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.execution_plans x where organization_id=${literal(org)}),
    'revisions',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.execution_plan_revisions x where organization_id=${literal(org)}),
    'packages',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.work_packages x where organization_id=${literal(org)}),
    'milestones',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.project_milestones x where organization_id=${literal(org)}),
    'tasks',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.project_tasks x where organization_id=${literal(org)}),
    'dependencies',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.task_dependencies x where organization_id=${literal(org)}),
    'receipts',(select coalesce(jsonb_agg(to_jsonb(x) order by submission_id),'[]') from private.operation_structure_receipts x where organization_id=${literal(org)}),
    'sources',(select coalesce(jsonb_agg(to_jsonb(x) order by kind,id),'[]') from private.operation_structure_sources x where organization_id=${literal(org)}),
    'events',(select count(*) from public.project_execution_events where organization_id=${literal(org)}),
    'financial',jsonb_build_object('payments',(select count(*) from public.payments where organization_id=${literal(org)}),'receipts',(select count(*) from public.receipts where organization_id=${literal(org)}),'invoices',(select count(*) from public.invoices where organization_id=${literal(org)}),'stock',(select count(*) from public.inventory_transactions where organization_id=${literal(org)})))`),
    );
  const { build } = await import('esbuild');
  const bundle = await build({
    stdin: {
      contents: `
    import assert from 'node:assert/strict';import{readFileSync}from'node:fs';
    import{parseOperationStructureContext}from'./apps/business-app/src/app/dashboard/operations/operation-structure-data';
    import{operationStructureReceiptSchema,operationStructureReceiptMatches,operationStructureOriginalSource,validateOperationStructureSubmission}from'./apps/business-app/src/app/dashboard/operations/operation-structure-model';
    const p=JSON.parse(readFileSync(0,'utf8'));if(p.context)parseOperationStructureContext(p.context,p.org,p.project,p.context.entity);
    if(p.receipt){const r=p.receipt;const receipt=operationStructureReceiptSchema.parse({ok:true,operation:r.operation,projectId:r.project_id,submissionId:r.submission_id,target:r.target,values:r.values,result:r.result});assert.ok(operationStructureReceiptMatches(receipt,p.original,r.submission_id,p.source?operationStructureOriginalSource(p.source):undefined));}
    if(p.checkCommand)validateOperationStructureSubmission(p.original,p.source,p.context.choices);
  `,
      resolveDir: process.cwd(),
      sourcefile: 'structure-contract.ts',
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
  const evidence = [];
  const interoperable = (
    c,
    receipt,
    command,
    checkCommand = false,
    actor = owner,
  ) => {
    const data = {
      org,
      project,
      actor,
      context: c,
      receipt,
      source: command?.source,
      originalChoices: command?.originalChoices,
      original: command
        ? {
            operation: command.operation,
            projectId: project,
            target: command.target,
            values: command.values,
          }
        : undefined,
      checkCommand,
    };
    const result = spawnSync(process.execPath, [contractFile], {
      input: JSON.stringify(data),
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    evidence.push(data);
    if (process.env.OPERATION_STRUCTURE_EVIDENCE_FILE)
      writeFileSync(
        process.env.OPERATION_STRUCTURE_EVIDENCE_FILE,
        JSON.stringify(evidence),
      );
  };
  const initial = snapshot();
  for (const entity of entities) interoperable(context(entity));
  assert.deepEqual(snapshot(), initial);
  for (const action of actions) {
    const c = make(action);
    const before = snapshot();
    assert.equal(json(rpc(c, true)), null);
    assert.deepEqual(snapshot(), before);
  }
  passed(
    'complete current entity sources and unknown receipt reads do not reserve commands or mutate business records',
  );
  for (const action of actions) {
    const c = make(action);
    if ('notes' in c.values)
      c.values.notes = 'a'.repeat(9000) + '😀'.repeat(700);
    interoperable(context(entityOf(action)), undefined, c, true);
    const before = snapshot(),
      receipt = send(c),
      after = snapshot();
    assert.equal(receipt.operation, action);
    assert.deepEqual(receipt.target, c.target);
    assert.deepEqual(receipt.values, c.values);
    assert.equal(receipt.result.version, c.target.recordVersion + 1);
    assert.equal(receipt.result.planVersion, c.target.planVersion);
    assert.equal(receipt.result.revisionVersion, c.target.revisionVersion);
    assert.deepEqual(after.plans, before.plans);
    assert.deepEqual(after.revisions, before.revisions);
    assert.deepEqual(after.financial, before.financial);
    assert.equal(after.events, before.events + 1);
    assert.deepEqual(send(c), receipt);
    assert.deepEqual(json(rpc(c, true)), receipt);
    assert.deepEqual(snapshot(), after);
    interoperable(context(entityOf(action)), receipt, c);
  }
  passed(
    'all five canonical actions retain exact original receipts and change only their physical record version',
  );
  for (const action of actions.filter((a) => a.startsWith('save_'))) {
    const one = prepare(action),
      two = prepare(action),
      a = send(one),
      b = send(two);
    assert.notEqual(a.result.id, b.result.id);
    assert.deepEqual(one.target, two.target);
    assert.deepEqual(json(rpc(one, true)), a);
    assert.deepEqual(json(rpc(two, true)), b);
  }
  passed(
    'independent unchanged creations for one plan remain eligible and keep separate command identities',
  );
  for (const action of actions.filter((a) => a.startsWith('save_'))) {
    const original = prepare(action);
    const first = send(original);
    const edit = prepare(action, first.result.id);
    edit.values.notes = '  Changed exact notes\n';
    const before = snapshot();
    const receipt = send(edit);
    assert.equal(receipt.result.version, 2);
    assert.equal(receipt.result.record.notes, edit.values.notes);
    assert.deepEqual(snapshot().revisions, before.revisions);
    interoperable(context(entityOf(action)), receipt, edit);
    assert.deepEqual(json(rpc(original, true)), first);
    const replace = { ...edit, key: randomUUID() };
    rejects(rpc(replace));
  }
  passed(
    'existing configuration changes keep immutable original effects and reject stale row sources',
  );
  for (const action of [
    'save_work_packages',
    'save_project_milestones',
    'save_project_tasks',
  ]) {
    const c = prepare(action),
      field = action === 'save_project_tasks' ? 'title' : 'name';
    c.values[field] = ' '.repeat(1500) + '😀'.repeat(200) + ' '.repeat(1500);
    interoperable(context(entityOf(action)), undefined, c, true);
    const receipt = send(c);
    assert.equal(receipt.result.record[field], c.values[field]);
    interoperable(context(entityOf(action)), receipt, c);
  }
  passed(
    'padded two-hundred-codepoint physical names and titles preserve their exact canonical text across all entities',
  );
  const historicalTask = addTask(),
    historicalDescription = 'Historical description '.repeat(1200),
    historicalBlockReason = 'Historical block reason '.repeat(1200);
  // A legal earlier stored row can exceed the current command text budget.
  // Populate it only inside this disposable fixture, then prove that the
  // actual canonical retained edit preserves every non-submitted field.
  run(
    `update public.project_tasks set description=${literal(historicalDescription)},block_reason=${literal(historicalBlockReason)},status='blocked',blocked_at=now(),blocked_by=${literal(owner)},version=version+1 where id=${literal(historicalTask)}`,
  );
  const historicalEdit = prepare('save_project_tasks', historicalTask);
  historicalEdit.values.description = '';
  historicalEdit.values.notes =
    'A new note keeps the complete original description and block reason';
  interoperable(context('project_tasks'), undefined, historicalEdit, true);
  const historicalReceipt = send(historicalEdit);
  assert.equal(
    historicalReceipt.result.record.description,
    historicalDescription,
  );
  assert.equal(
    historicalReceipt.result.record.block_reason,
    historicalBlockReason,
  );
  interoperable(context('project_tasks'), historicalReceipt, historicalEdit);
  passed(
    'historical descriptions and block reasons above twenty thousand characters remain complete through source reads and canonical blank edits',
  );
  const milestone = prepare('save_project_milestones');
  Object.assign(milestone.values, {
    owner_id: owner,
    planned_start: '2026-12-24',
    planned_end: '2027-01-31',
    sequence: '0x2a',
  });
  const firstMilestone = send(milestone);
  assert.equal(firstMilestone.result.record.sequence, 42);
  const blank = prepare('save_project_milestones', firstMilestone.result.id);
  Object.assign(blank.values, {
    owner_id: '',
    planned_start: '',
    planned_end: '',
    description: '',
    notes: '',
    sequence: '',
  });
  const blankResult = send(blank);
  for (const key of [
    'owner_id',
    'planned_start',
    'planned_end',
    'description',
    'notes',
    'sequence',
  ])
    assert.deepEqual(
      blankResult.result.record[key],
      firstMilestone.result.record[key],
    );
  interoperable(context('project_milestones'), blankResult, blank);
  for (const sequence of [
    '00042',
    '4.2e1',
    '0b101010',
    '0o52',
    '  42  ',
    '\u00a0',
    '-0',
  ]) {
    const c = prepare('save_project_milestones');
    c.values.sequence = sequence;
    const r = send(c);
    assert.equal(
      r.result.record.sequence,
      JSON.parse(JSON.stringify(Number(sequence))),
    );
    interoperable(context('project_milestones'), r, c);
  }
  const packageWithArea = prepare('save_work_packages');
  const areas = context('work_packages').choices.areas;
  assert.ok(areas.length);
  packageWithArea.values.area_id = areas[0].id.toUpperCase();
  const areaResult = send(packageWithArea);
  assert.equal(areaResult.result.record.area_id, areas[0].id);
  interoperable(context('work_packages'), areaResult, packageWithArea);
  passed(
    'blank optional edits preserve saved references dates and numbers while exact raw text survives canonical conversion',
  );
  for (const [action, fields] of [
    ['save_work_packages', { weight: '0' }],
    ['save_work_packages', { weight: '1e2' }],
    ['save_work_packages', { name: ' '.repeat(20) }],
    ['save_project_milestones', { sequence: '1.2' }],
    ['save_project_milestones', { sequence: '0x10000000000000000000' }],
    ['save_project_milestones', { planned_start: '2026-02-30' }],
    [
      'save_project_milestones',
      { planned_start: '2027-01-01', planned_end: '2026-12-24' },
    ],
    ['save_project_tasks', { title: 'x'.repeat(201) }],
    ['save_project_tasks', { assigned_to: randomUUID() }],
    ['save_project_tasks', { notes: 'x'.repeat(10001) }],
    ['save_project_tasks', { plan_id: randomUUID() }],
    ['save_project_tasks', { project_id: randomUUID() }],
  ]) {
    const c = prepare(action);
    Object.assign(c.values, fields);
    const before = snapshot();
    rejects(rpc(c), '22023|23514|42501|22003|22008');
    assert.deepEqual(snapshot(), before);
    assert.equal(json(rpc(c, true)), null);
  }
  const unfinished = prepare('save_project_tasks');
  unfinished.values.weight = '-';
  assert.equal(json(rpc(unfinished, true)), null);
  rejects(
    rpc({ ...unfinished, values: { ...unfinished.values, unexpected: 'x' } }),
    '22023',
  );
  passed(
    'unfinished invalid overflow foreign reference and surplus inputs cannot reserve an original or mutate canonical state',
  );
  const tasks = [addTask(), addTask(), addTask()];
  const dependency = (operation, task, predecessor) => ({
    operation,
    target: current('project_tasks', task).target,
    values: { predecessor_id: predecessor },
    key: randomUUID(),
    source: current('project_tasks', task),
    originalChoices: context('project_tasks').choices,
  });
  send(dependency('dependency_add', tasks[1], tasks[0]));
  send(dependency('dependency_add', tasks[2], tasks[1]));
  rejects(rpc(dependency('dependency_add', tasks[0], tasks[2])), '23514');
  rejects(rpc(dependency('dependency_add', tasks[0], tasks[0])), '22023');
  const noOp = dependency('dependency_add', tasks[1], tasks[0]),
    existing = snapshot().dependencies.find((d) => d.task_id === tasks[1]);
  const noOpResult = send(noOp);
  assert.deepEqual(noOpResult.result.dependency.record, existing);
  send(dependency('dependency_remove', tasks[1], tasks[0]));
  const absent = dependency('dependency_remove', tasks[1], tasks[0]);
  const absentResult = send(absent);
  assert.equal(absentResult.result.dependency.present, false);
  assert.equal(absentResult.result.dependency.record, null);
  interoperable(context('project_tasks'), absentResult, absent);
  passed(
    'dependency cycles and self references are rejected while canonical add remove and no-op row effects remain exact',
  );
  const scopeContext = context('work_packages');
  assert.ok(scopeContext.choices.scopes.length);
  const scope = scopeContext.choices.scopes.find(
    (s) => s.contractId === current('work_packages').plan.contractId,
  );
  const scoped = prepare('save_work_packages');
  scoped.values.scope_id = scope.id;
  scoped.values.source_type = 'manual';
  const scopedResult = send(scoped);
  assert.equal(scopedResult.result.record.source_type, scope.sourceType);
  assert.equal(scopedResult.result.record.source_id, scope.sourceId);
  interoperable(context('work_packages'), scopedResult, scoped);
  passed(
    'current estimate scope normalizes its authoritative commercial source without rewriting the retained original',
  );
  for (const action of actions) {
    const c = make(action);
    const before = snapshot();
    run(
      `create function public.test_structure_receipt_failure() returns trigger language plpgsql as $$begin raise exception 'TEST_RECEIPT_FAILURE' using errcode='P0001';end$$;create trigger zz_structure_receipt_failure before update on private.operation_structure_receipts for each row execute function public.test_structure_receipt_failure()`,
    );
    rejects(rpc(c), 'P0001');
    run(
      'drop trigger zz_structure_receipt_failure on private.operation_structure_receipts;drop function public.test_structure_receipt_failure()',
    );
    assert.deepEqual(snapshot(), before);
    assert.equal(json(rpc(c, true)), null);
  }
  passed(
    'receipt completion failure rolls back every physical mutation event epoch and original reservation atomically',
  );
  for (const action of actions) {
    const c = make(action),
      before = snapshot(),
      entity = entityOf(action);
    const field =
      entity === 'work_packages'
        ? 'name'
        : entity === 'project_milestones'
          ? 'name'
          : 'notes';
    run(
      `create function public.test_structure_effect_corruption() returns trigger language plpgsql as $$begin new.${field}='Unexpected canonical rewrite';return new;end$$;create trigger zz_structure_effect_corruption before insert or update on public.${entity} for each row execute function public.test_structure_effect_corruption()`,
    );
    rejects(rpc(c));
    run(
      `drop trigger zz_structure_effect_corruption on public.${entity};drop function public.test_structure_effect_corruption()`,
    );
    assert.deepEqual(snapshot(), before);
  }
  const badPlan = prepare('save_project_tasks'),
    beforeBadPlan = snapshot();
  run(
    `create function public.test_structure_plan_corruption() returns trigger language plpgsql as $$begin update public.execution_plans set notes='Unexpected parent mutation' where id=new.plan_id;return new;end$$;create trigger zz_structure_plan_corruption after insert on public.project_tasks for each row execute function public.test_structure_plan_corruption()`,
  );
  rejects(rpc(badPlan));
  run(
    'drop trigger zz_structure_plan_corruption on public.project_tasks;drop function public.test_structure_plan_corruption()',
  );
  assert.deepEqual(snapshot(), beforeBadPlan);
  passed(
    'incorrect canonical field or parent effects cannot produce a synthetic acknowledgment and roll back atomically',
  );
  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = randomUUID();
  run(
    `begin;insert into auth.users(id,email) values(${literal(member)},'retained-structure@example.test');insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},${literal(member)},'active');insert into public.roles(id,organization_id,key,name) values(${literal(memberRole)},${literal(org)},'retained_structure','Retained structure');insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in ('execution.view','execution.manage','task.view','task.manage','milestone.view','milestone.manage');insert into public.membership_roles(organization_id,membership_id,role_id)select ${literal(org)},id,${literal(memberRole)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};insert into public.project_execution_members(organization_id,project_id,user_id)values(${literal(org)},${literal(project)},${literal(member)});commit;`,
  );
  const grants = (keys, enabled) =>
    enabled
      ? `insert into public.role_permissions(organization_id,role_id,permission_id)select ${literal(org)},${literal(memberRole)},id from public.permissions where key in (${keys.map(literal).join(',')}) on conflict do nothing`
      : `delete from public.role_permissions where role_id=${literal(memberRole)} and permission_id in(select id from public.permissions where key in (${keys.map(literal).join(',')}))`;
  const memberC = prepare('save_project_tasks', null, member),
    memberProof = send(memberC, member),
    memberPending = prepare('save_project_tasks', null, member);
  run(grants(['task.manage', 'execution.manage'], false));
  const readState = snapshot();
  assert.deepEqual(json(rpc(memberC, true), member), memberProof);
  assert.deepEqual(send(memberC, member), memberProof);
  assert.deepEqual(snapshot(), readState);
  rejects(rpc(memberPending), '40001', member);
  run(grants(['execution.view'], false));
  const narrow = context('project_tasks', member);
  assert.equal(narrow.access.view, true);
  assert.equal(narrow.access.executionView, false);
  assert.deepEqual(narrow.sources, []);
  interoperable(narrow, memberProof, memberC, false, member);
  assert.deepEqual(json(rpc(memberC, true), member), memberProof);
  run(grants(['task.view'], false));
  rejects(rpc(memberC, true), '42501', member);
  run(
    grants(
      ['execution.view', 'task.view', 'task.manage', 'execution.manage'],
      true,
    ),
  );
  rejects(rpc(memberPending), '40001', member);
  assert.equal(json(rpc(memberC, true)), null);
  passed(
    'independent entity read authority recovers originals after write and execution access loss without granting authoring or another actor proof',
  );
  const kept = prepare(
    'save_project_milestones',
    firstMilestone.result.id,
    member,
  );
  assert.deepEqual(
    context('project_milestones', member).choices.members.map((x) => x.id),
    [member],
  );
  assert.ok(
    kept.source.keptReferences.some(
      (x) => x.field === 'owner_id' && x.id === owner && x.eligible,
    ),
  );
  kept.values.notes = 'Member preserves undisclosed existing assignee';
  const keptProof = send(kept, member);
  assert.equal(keptProof.result.record.owner_id, owner);
  interoperable(
    context('project_milestones', member),
    keptProof,
    kept,
    false,
    member,
  );
  const selected = prepare('save_project_milestones', null, member);
  selected.values.owner_id = owner;
  rejects(rpc(selected), '42501', member);
  const selectedArea = prepare('save_work_packages', null, member);
  selectedArea.values.area_id = areas[0].id;
  assert.equal(context('work_packages', member).choices.areas, null);
  rejects(rpc(selectedArea), '42501', member);
  passed(
    'reference directories honor current RLS visibility while narrow unchanged reference eligibility preserves authorized saved relationships',
  );
  const outcome = (r, code) => {
    if (code) {
      assert.notEqual(r.code, 0);
      assert.match(r.error, new RegExp(code + ':'));
    } else assert.equal(r.code, 0, r.error);
    assert.doesNotMatch(r.error, /40P01:/);
  };
  const resultOf = (r) =>
    JSON.parse(r.output.split(/\r?\n/).find((line) => line.startsWith('{')));
  for (const action of actions) {
    const c = make(action),
      before = snapshot(),
      holder = session(rpc(c), action + ' original first', owner, true);
    await holder.ready();
    assert.equal(json(rpc(c, true)), null);
    assert.deepEqual(snapshot(), before);
    const follower = session(rpc(c), action + ' original follower');
    await waiting(follower, holder);
    holder.finish('commit');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b);
    assert.deepEqual(resultOf(a), resultOf(b));
    assert.equal(snapshot().events, before.events + 1);
    competingCases++;
  }
  passed(
    'same original concurrent deliveries share one canonical effect and receipt lookup remains nonblocking',
  );
  for (const action of actions) {
    const c = make(action),
      changed = {
        ...c,
        values: {
          ...c.values,
          ...(action.startsWith('dependency_')
            ? { predecessor_id: randomUUID() }
            : { notes: c.values.notes + ' changed' }),
        },
      },
      holder = session(rpc(c), action + ' immutable original', owner, true);
    await holder.ready();
    const follower = session(rpc(changed), action + ' replacement');
    await waiting(follower, holder);
    holder.finish('commit');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b, '40001');
    assert.deepEqual(json(rpc(c, true)), resultOf(a));
    competingCases++;
  }
  passed(
    'concurrent reuse of a submission identity cannot substitute raw values or predecessor relationships',
  );
  for (const action of actions) {
    const c = make(action),
      before = snapshot(),
      holder = session(rpc(c), action + ' rolled back', owner, true);
    await holder.ready();
    const follower = session(rpc(c), action + ' after rollback');
    await waiting(follower, holder);
    holder.finish('rollback');
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b);
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(rpc(c, true)), resultOf(b));
    competingCases++;
  }
  passed(
    'rolled back first deliveries leave no phantom reservation and one competing delivery commits exactly once',
  );
  for (const action of [
    'save_work_packages',
    'save_project_milestones',
    'save_project_tasks',
  ]) {
    const a = prepare(action),
      b = prepare(action),
      holder = session(rpc(a), action + ' independent first', owner, true);
    await holder.ready();
    const follower = session(rpc(b), action + ' independent second');
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two);
    assert.notEqual(resultOf(one).result.id, resultOf(two).result.id);
    competingCases++;
  }
  for (const action of [
    'save_work_packages',
    'save_project_milestones',
    'save_project_tasks',
  ]) {
    const id = send(prepare(action)).result.id,
      a = prepare(action, id),
      b = { ...a, key: randomUUID() },
      holder = session(rpc(a), action + ' exact edit first', owner, true);
    await holder.ready();
    const follower = session(rpc(b), action + ' stale edit second');
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, '40001');
    competingCases++;
  }
  passed(
    'competing independent creations remain eligible while edits to the same row reject stale original sources',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = prepare('save_project_tasks', null, member);
    const holder = session(
      `reset role;select 1 from public.organizations where id=${literal(org)} for update;${grants(['task.manage'], false)}`,
      'write revocation ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(c),
      'pending after revocation ' + ending,
      member,
    );
    await waiting(follower, holder);
    holder.finish(ending);
    const [a, b] = await Promise.all([holder.done, follower.done]);
    outcome(a);
    outcome(b, ending === 'commit' ? '40001' : undefined);
    run(grants(['task.manage'], true));
    competingCases++;
  }
  for (const table of [
    'project_tasks',
    'project_milestones',
    'work_packages',
    'execution_plan_revisions',
    'execution_plans',
    'project_areas',
  ]) {
    const c = prepare('save_project_tasks');
    const id = run(
      `select id from public.${table} where organization_id=${literal(org)} ${table === 'project_areas' ? `and project_id=${literal(project)}` : table === 'execution_plans' ? `and id=${literal(plan)}` : `and plan_id=${literal(plan)}`} order by id limit 1`,
    );
    assert.ok(id);
    const holder = session(
      `reset role;select 1 from public.${table} where id=${literal(id)} for update`,
      'inverse ' + table,
      owner,
      true,
    );
    await holder.ready();
    const follower = session(rpc(c), 'inverse contender ' + table);
    const b = await follower.done;
    outcome(b, '40001');
    holder.finish('rollback');
    outcome(await holder.done);
    assert.equal(json(rpc(c, true)), null);
    competingCases++;
  }
  passed(
    'current permissions are rechecked after competing revocations and inverse row locks fail safely without deadlock',
  );
  const stale = prepare('save_project_tasks');
  run(
    `begin;update public.execution_plans set notes=notes||' transient' where id=${literal(plan)};update public.execution_plans set notes='' where id=${literal(plan)};commit;`,
  );
  rejects(rpc(stale));
  const selectedTask = addTask(),
    oldSource = prepare('save_project_tasks', selectedTask);
  run(
    `begin;update public.project_tasks set title=title||' transient' where id=${literal(selectedTask)};update public.project_tasks set title=${literal(oldSource.source.record.title)} where id=${literal(selectedTask)};commit;`,
  );
  rejects(rpc(oldSource));
  run(
    `update private.operation_structure_sources set version=2147483647 where organization_id=${literal(org)} and kind='record_project_tasks' and id=${literal(selectedTask)}`,
  );
  const epoch = current('project_tasks', selectedTask).target;
  run(
    `update public.project_tasks set updated_at=updated_at where id=${literal(selectedTask)}`,
  );
  assert.notEqual(
    current('project_tasks', selectedTask).target.context.split(':')[0],
    epoch.context.split(':')[0],
  );
  passed(
    'physical source ABA changes and epoch rollover invalidate old review without erasing original receipt evidence',
  );
  const capacityBefore = snapshot();
  const huge = JSON.parse(
    run(
      `begin;set local request.jwt.claim.sub=${literal(owner)};insert into public.project_tasks(organization_id,project_id,plan_id,title)select ${literal(org)},${literal(project)},${literal(plan)},'Capacity task '||n from generate_series(1,501)n;select public.operation_structure_context(${literal(org)},${literal(project)},'project_tasks');rollback;`,
    )
      .split(/\r?\n/)
      .find((line) => line.startsWith('{')),
  );
  assert.equal(huge.access.complete, false);
  assert.deepEqual(huge.sources, []);
  assert.deepEqual(huge.creations, []);
  interoperable(huge);
  assert.deepEqual(snapshot(), capacityBefore);
  const hugeBytes = JSON.parse(
    run(
      `begin;set local request.jwt.claim.sub=${literal(owner)};update public.project_tasks set description=repeat('x',1048577) where id=${literal(selectedTask)};select public.operation_structure_context(${literal(org)},${literal(project)},'project_tasks');rollback;`,
    )
      .split(/\r?\n/)
      .find((line) => line.startsWith('{')),
  );
  assert.equal(hugeBytes.access.complete, false);
  interoperable(hugeBytes);
  assert.deepEqual(snapshot(), capacityBefore);
  passed(
    'complete source count and aggregate byte bounds fail closed without truncated authority or original loss',
  );
  const removed = prepare('save_work_packages'),
    removedReceipt = send(removed);
  run(
    `delete from public.work_packages where id=${literal(removedReceipt.result.id)}`,
  );
  const removedState = snapshot();
  assert.deepEqual(json(rpc(removed, true)), removedReceipt);
  assert.deepEqual(send(removed), removedReceipt);
  assert.deepEqual(snapshot(), removedState);
  rejects(
    `update private.operation_structure_receipts set receipt='{}' where organization_id=${literal(org)}`,
    '42501',
  );
  rejects(
    `reset role;update private.operation_structure_receipts set receipt='{}' where organization_id=${literal(org)}`,
    '40001',
  );
  rejects(rpc(removed, true, randomUUID()), '42501');
  rejects('reset role;set local role anon;' + rpc(removed, true), '42501');
  passed(
    'original receipt recovery survives record removal while cross-company anonymous and private-proof mutation paths stay closed',
  );
  for (const entity of entities) interoperable(context(entity));
  if (process.env.OPERATION_STRUCTURE_EVIDENCE_FILE)
    writeFileSync(
      process.env.OPERATION_STRUCTURE_EVIDENCE_FILE,
      JSON.stringify(evidence),
    );
  assert.ok(competingCases >= 29);
  assert.ok(lockWaits >= 23);
  passed(
    competingCases +
      ' real competing PostgreSQL sessions cases including ' +
      lockWaits +
      ' observed lock waits completed without deadlocks',
  );
} finally {
  rmSync(schemaDirectory, { recursive: true, force: true });
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^operation_structure_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
