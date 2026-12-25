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
const database = 'operation_snag_' + randomUUID().replaceAll('-', '');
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
const schemaDirectory = mkdtempSync(join(tmpdir(), 'operation-snag-contract-'));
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
  const applicationName = 'snag_' + randomUUID();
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
      timeout: verifyCanonical ? 900000 : 300000,
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
        OPERATION_SNAG_HARNESS_RUNNING: '1',
        OPERATION_INSPECTION_HARNESS_RUNNING: '1',
        OPERATION_STOCK_HARNESS_RUNNING: '1',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical)
    passed(
      'the complete canonical database regression suite accepts the additive snag migration',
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
    passed('applied snag RPC types match the generated catalog');
  }
  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
    /rollback;\s*$/i,
    '',
  );
  const operations = readFileSync(file('tests/operations.sql'), 'utf8'),
    boundary = " perform public.operations_plan(org,'approve'";
  assert.ok(operations.includes(boundary));
  run(
    execution +
      operations.slice(0, operations.indexOf(boundary)) +
      'end$$;commit;',
  );
  const project = run(
    "select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'",
  );
  const plan = run(
    `select id from public.execution_plans where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb';
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  const { build } = await import('esbuild');
  const bundle = await build({
    stdin: {
      contents:
        "export * as model from './apps/business-app/src/app/dashboard/operations/operation-snag-model';export * as command from './apps/business-app/src/app/dashboard/operations/operation-snag-command';export * as form from './apps/business-app/src/app/dashboard/operations/operation-snag-form';",
      resolveDir: process.cwd(),
      sourcefile: 'snag-contract.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  const contractFile = join(schemaDirectory, 'contract.mjs');
  writeFileSync(contractFile, bundle.outputFiles[0].text);
  const {
    model,
    command: commands,
    form,
  } = await import(pathToFileURL(contractFile).href);
  const evidence = [];
  const exportEvidence = () => {
    if (process.env.OPERATION_SNAG_EVIDENCE_FILE)
      writeFileSync(
        process.env.OPERATION_SNAG_EVIDENCE_FILE,
        JSON.stringify(evidence),
      );
  };
  let contexts = 0,
    canonicalCommands = 0,
    exactReceipts = 0,
    groups = 0;
  const pass = (label) => {
    groups++;
    passed(label);
  };
  const parseContext = (transport) => {
    const { organization_id, project_id, actor_id, ...body } = transport;
    return model.operationSnagContextSchema.parse({
      ...body,
      organizationId: organization_id,
      projectId: project_id,
      actorId: actor_id,
    });
  };
  const context = (actor = owner, scope = project) => {
    const transport = json(
        `select public.operation_snag_context(${literal(org)},${literal(scope)})`,
        actor,
      ),
      parsed = parseContext(transport);
    assert.equal(parsed.organizationId, org);
    assert.equal(parsed.projectId, scope);
    assert.equal(parsed.actorId, actor);
    contexts++;
    evidence.push({
      actor,
      organization: org,
      project: scope,
      context: transport,
    });
    exportEvidence();
    return parsed;
  };
  const prepare = (
    operation = 'snag_create',
    recordId = null,
    seed = {},
    actor = owner,
    existingContext,
  ) => {
    const c = existingContext ?? context(actor);
    assert.equal(c.access.complete, true, c.reason);
    const identity = {
      operation,
      projectId: c.projectId,
      mode: operation === 'snag_create' ? 'creation' : 'record',
      recordId: recordId ?? randomUUID(),
    };
    const row =
      c.records.find((entry) => entry.record.id === recordId)?.record ?? null;
    const values = {
      ...form.newOperationSnagForm(operation, c.projectId, row),
      ...(operation === 'snag_create'
        ? { title: ' Retained door gap ', description: 'Raw snag details' }
        : {}),
      ...seed,
    };
    const review = model.reviewOperationSnag(c, identity, values),
      ready = model.operationSnagSubmission(identity, values, review);
    return {
      actor,
      organization: org,
      project: c.projectId,
      context: c,
      identity,
      values,
      review,
      ...ready,
      submissionId: randomUUID(),
    };
  };
  const sql = (p, rpc = 'commit') =>
    `select public.operation_snag_${rpc}(${literal(org)},${literal(p.project)},${literal(p.command.operation)},${value(p.command.target)},${value(p.command.values)},${literal(p.submissionId)})`;
  const confirmed = async (p, envelope) => {
    const receipt = {
      ok: true,
      operation: envelope.operation,
      projectId: envelope.project_id,
      submissionId: envelope.submission_id,
      target: envelope.target,
      values: envelope.values,
      result: envelope.result,
    };
    assert.equal(envelope.organization_id, org);
    assert.equal(envelope.actor_id, p.actor);
    assert.equal(envelope.project_id, p.project);
    assert.equal(
      await model.operationSnagReceiptMatches(
        receipt,
        p.command,
        p.submissionId,
        p.source,
      ),
      true,
      'exact SQL snag row/source effect',
    );
    assert.equal(
      await model.operationSnagReceiptMatches(
        receipt,
        p.command,
        p.submissionId,
      ),
      true,
      'exact SQL receipt lookup projection',
    );
    if (p.identity.mode === 'creation') {
      assert.notEqual(receipt.result.id, p.identity.recordId);
      assert.notEqual(receipt.result.id, p.submissionId);
    }
    canonicalCommands++;
    exactReceipts++;
    evidence.push({ ...p, context: undefined, receipt, envelope });
    exportEvidence();
    return receipt;
  };
  const commit = async (p) => confirmed(p, json(sql(p), p.actor));
  const created = prepare();
  const first = await commit(created);
  assert.equal(first.result.status, 'open');
  assert.equal(first.result.record.title, 'Retained door gap');
  pass(
    'independent creation raw title conversion exact physical row and private Boolean witness',
  );
  const expectHeld = (p, pattern = /ERROR:/) => {
    assert.throws(() => run(auth(sql(p), p.actor)), pattern);
    assert.equal(
      run(
        `select count(*) from private.operation_snag_receipts where organization_id=${literal(org)} and actor_id=${literal(p.actor)} and submission_id=${literal(p.submissionId)}`,
      ),
      '0',
    );
  };
  const record = (id) =>
    JSON.parse(
      run(
        `select to_jsonb(s) from public.project_snags s where id=${literal(id)}`,
      ),
    );
  const immutablePhysical = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'plans',(select jsonb_agg(to_jsonb(x)order by id)from public.execution_plans x where organization_id=${literal(org)}),
    'revisions',(select jsonb_agg(to_jsonb(x)order by id)from public.execution_plan_revisions x where organization_id=${literal(org)}),
    'tasks',(select jsonb_agg(to_jsonb(x)order by id)from public.project_tasks x where organization_id=${literal(org)}),
    'packages',(select jsonb_agg(to_jsonb(x)order by id)from public.work_packages x where organization_id=${literal(org)}),
    'milestones',(select jsonb_agg(to_jsonb(x)order by id)from public.project_milestones x where organization_id=${literal(org)}),
    'inspections',(select jsonb_agg(to_jsonb(x)order by id)from public.project_inspections x where organization_id=${literal(org)}),
    'handovers',(select jsonb_agg(to_jsonb(x)order by id)from public.handover_records x where organization_id=${literal(org)}),
    'movements',(select jsonb_agg(to_jsonb(x)order by id)from public.inventory_movements x where organization_id=${literal(org)}))`),
    );
  const physicalBefore = immutablePhysical();
  const vendor = run(
    `select id from public.vendors where organization_id=${literal(org)} and status='active' order by id limit 1`,
  );
  assert.ok(vendor);
  let active = first;
  for (const [operation, seed] of [
    ['snag_assign', { assigned_to: owner, vendor_id: vendor }],
    [
      'snag_in_progress',
      { resolution: '', verification: '  Optional\tcontext  ' },
    ],
    [
      'snag_ready_for_review',
      { resolution: ' Work completed ', verification: '' },
    ],
    ['snag_verified', { resolution: '', verification: ' Checked on site ' }],
    ['snag_closed', { resolution: '', verification: ' Closing evidence ' }],
    ['snag_reopened', { resolution: '', verification: ' New issue observed ' }],
  ])
    active = await commit(prepare(operation, active.result.id, seed));
  assert.equal(active.result.version, 7);
  assert.equal(active.result.record.resolution, ' Work completed ');
  assert.deepEqual(immutablePhysical(), physicalBefore);
  pass(
    'all seven actions preserve exact canonical state transitions evidence version advances events and unrelated physical records',
  );
  active = await commit(
    prepare('snag_assign', active.result.id, {
      assigned_to: owner,
      vendor_id: '',
    }),
  );
  assert.equal(active.result.record.vendor_id, null);
  active = await commit(
    prepare('snag_assign', active.result.id, {
      assigned_to: '',
      vendor_id: vendor,
    }),
  );
  assert.equal(active.result.record.assigned_to, null);
  const sameAssignment = prepare('snag_assign', active.result.id, {
    assigned_to: '',
    vendor_id: vendor,
  });
  active = await commit(sameAssignment);
  assert.equal(active.result.version, 10);
  assert.equal(active.result.status, 'assigned');
  pass(
    'assignment accepts either or both references clears an omitted counterpart and always advances the row even for identical assignments',
  );
  const base = context(),
    independentA = prepare(
      'snag_create',
      null,
      { title: 'Independent A' },
      owner,
      base,
    ),
    independentB = prepare(
      'snag_create',
      null,
      { title: 'Independent B' },
      owner,
      base,
    );
  const resultA = await commit(independentA);
  const afterA = context();
  assert.equal(afterA.creation.context, base.creation.context);
  const resultB = await commit(independentB);
  assert.notEqual(resultA.result.id, resultB.result.id);
  assert.deepEqual(
    json(sql(independentA)),
    json(sql(independentA, 'receipt_read')),
  );
  const changedOriginal = {
    ...independentA,
    command: {
      ...independentA.command,
      values: {
        ...independentA.command.values,
        title: 'Changed immutable title',
      },
    },
  };
  assert.throws(
    () => run(auth(sql(changedOriginal))),
    /original snag change changed/,
  );
  pass(
    'independent local creation slots survive sibling inserts and exact repeat delivery recovers only the original immutable receipt',
  );
  const unicode = await commit(
    prepare('snag_create', null, {
      title: ' \u00a0' + '😀'.repeat(100) + '\ufeff ',
      description: '😀'.repeat(1500),
    }),
  );
  assert.equal(unicode.result.record.title, '😀'.repeat(100));
  assert.equal(unicode.result.record.description.length, 3000);
  const invalidCreate = prepare();
  for (const seed of [
    { title: ' ' },
    { title: '😀'.repeat(100) + 'x' },
    { description: 'x'.repeat(3001) },
    { priority: 'urgent' },
    { project_id: randomUUID() },
  ]) {
    const p = {
      ...invalidCreate,
      submissionId: randomUUID(),
      command: {
        ...invalidCreate.command,
        values: { ...invalidCreate.command.values, ...seed },
      },
    };
    expectHeld(p, /22023/);
  }
  const codepointEvidence = 'x'.repeat(9900) + '😀'.repeat(100);
  assert.equal(codepointEvidence.length, 10100);
  assert.equal(Array.from(codepointEvidence).length, 10000);
  for (const [operation, field, other] of [
    ['snag_in_progress', 'resolution', { verification: '' }],
    ['snag_ready_for_review', 'verification', { resolution: 'Work completed' }],
  ]) {
    const p = prepare(operation, unicode.result.id, {
      ...other,
      [field]: codepointEvidence,
    });
    const exceeded = {
      ...p,
      submissionId: randomUUID(),
      command: {
        ...p.command,
        values: { ...p.command.values, [field]: codepointEvidence + 'x' },
      },
    };
    assert.throws(
      () => commands.operationSnagCanonicalInput(exceeded.command),
      /10,000/,
    );
    expectHeld(exceeded, /10000 characters/);
    const accepted = await commit({
      ...p,
      scenario: 'transition_codepoint_boundary',
      diagnostics: { field, codepoints: 10000, utf16Units: 10100 },
    });
    assert.equal(accepted.result.record[field], codepointEvidence);
  }
  const evidenceTarget = prepare('snag_in_progress', resultB.result.id);
  const byteOverflow = {
    ...evidenceTarget,
    submissionId: randomUUID(),
    command: {
      ...evidenceTarget.command,
      values: {
        status: 'in_progress',
        resolution: 'a'.repeat(10000),
        verification: 'b'.repeat(10000),
      },
    },
  };
  expectHeld(byteOverflow, /20000 bytes/);
  const progressed = await commit(evidenceTarget),
    required = prepare('snag_ready_for_review', progressed.result.id, {
      resolution: 'Valid evidence',
    });
  for (const resolution of ['', '  a  ', '\u00a0\u00a0\u00a0'])
    expectHeld(
      {
        ...required,
        submissionId: randomUUID(),
        command: {
          ...required.command,
          values: { ...required.command.values, resolution },
        },
      },
      /evidence required/,
    );
  await commit(
    prepare('snag_ready_for_review', progressed.result.id, {
      resolution: '\ta\t',
      verification: '',
    }),
  );
  pass(
    'raw UTF-16 limits JavaScript title conversion canonical codepoint evidence limits and the exact 20000-byte JSONB envelope agree with shared conversion',
  );
  const capRow = await commit(
    prepare('snag_create', null, { title: 'Exact canonical byte boundary' }),
  );
  const capCommand = prepare('snag_in_progress', capRow.result.id, {
    resolution: 'a'.repeat(10000),
    verification: 'b',
  });
  const initialBytes = commands.operationSnagJsonbBytes({
    id: capRow.result.id,
    version: 1,
    status: 'in_progress',
    resolution: 'a'.repeat(10000),
    verification: 'b'.repeat(10000),
  });
  const boundaryValues = {
    status: 'in_progress',
    resolution: 'a'.repeat(10000),
    verification: 'b'.repeat(30000 - initialBytes),
  };
  const boundaryOriginal = {
    ...capCommand,
    command: { ...capCommand.command, values: boundaryValues },
  };
  assert.equal(
    commands.operationSnagJsonbBytes(
      commands.operationSnagCanonicalInput(boundaryOriginal.command),
    ),
    20000,
  );
  expectHeld(
    {
      ...boundaryOriginal,
      submissionId: randomUUID(),
      command: {
        ...boundaryOriginal.command,
        values: {
          ...boundaryValues,
          verification: boundaryValues.verification + 'b',
        },
      },
    },
    /20000 bytes/,
  );
  await commit(boundaryOriginal);
  pass(
    'an exact 20000-byte canonical JSONB command succeeds and one additional byte is rejected atomically',
  );
  const stale = prepare('snag_assign', resultA.result.id, {
    assigned_to: owner,
    vendor_id: '',
  });
  run(
    auth(
      `select public.operations_snag(${literal(org)},'assign',${value({ id: resultA.result.id, version: 1, vendor_id: vendor })})`,
    ),
  );
  const staleBefore = record(resultA.result.id);
  expectHeld(stale, /authority changed/);
  assert.deepEqual(record(resultA.result.id), staleBefore);
  const wrongScope = {
    ...prepare(),
    project: randomUUID(),
    command: { ...prepare().command, projectId: randomUUID() },
  };
  expectHeld(wrongScope, /42501/);
  const malformed = prepare();
  malformed.command.target = { ...malformed.command.target, unexpected: true };
  expectHeld(malformed, /22023/);
  pass(
    'stale own-record versions conflicting scopes and unknown original fields fail before reservation or canonical effects',
  );
  const selected = prepare('snag_assign', active.result.id, {
    assigned_to: owner,
    vendor_id: vendor,
  });
  const oldVendor = run(
    `select name from public.vendors where id=${literal(vendor)}`,
  );
  run(
    `begin;update public.vendors set name=name||' transient' where id=${literal(vendor)};update public.vendors set name=${literal(oldVendor)} where id=${literal(vendor)};commit;`,
  );
  expectHeld(selected, /reference changed/);
  const selectedMember = prepare('snag_assign', active.result.id, {
    assigned_to: owner,
    vendor_id: '',
  });
  const oldLabel = run(
    `select full_name from public.profiles where id=${literal(owner)}`,
  );
  run(
    `begin;update public.profiles set full_name='Transient selected member' where id=${literal(owner)};update public.profiles set full_name=${literal(oldLabel)} where id=${literal(owner)};commit;`,
  );
  expectHeld(selectedMember, /reference changed/);
  const unrelated = prepare('snag_assign', active.result.id, {
    assigned_to: owner,
    vendor_id: '',
  });
  run(
    auth(
      `select public.execution_configure(${literal(org)},'vendors',${value({ name: 'Unrelated new vendor', code: 'SNAG-UNRELATED-VENDOR' })})`,
    ),
  );
  await commit(unrelated);
  pass(
    'selected reference ABA is held while an unrelated vendor insert leaves the reviewed selected assignment deliverable',
  );
  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = 'acacacac-acac-4cac-8cac-acacacacacac';
  run(
    `begin;insert into auth.users(id,email)values(${literal(member)},'retained-snag@example.test');insert into public.organization_memberships(organization_id,user_id,status)values(${literal(org)},${literal(member)},'active');insert into public.roles(id,organization_id,key,name)values(${literal(memberRole)},${literal(org)},'retained_snag','Retained snag');insert into public.role_permissions(organization_id,role_id,permission_id)select ${literal(org)},${literal(memberRole)},id from public.permissions where key in('snag.view','snag.create','snag.assign','snag.verify','execution.view');insert into public.membership_roles(organization_id,membership_id,role_id)select ${literal(org)},id,${literal(memberRole)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};insert into public.project_execution_members(organization_id,project_id,user_id)values(${literal(org)},${literal(project)},${literal(member)});commit;`,
  );
  const permissions = (keys, enabled) =>
    enabled
      ? `insert into public.role_permissions(organization_id,role_id,permission_id)select ${literal(org)},${literal(memberRole)},id from public.permissions where key in(${keys.map(literal).join(',')})on conflict do nothing`
      : `delete from public.role_permissions where role_id=${literal(memberRole)} and permission_id in(select id from public.permissions where key in(${keys.map(literal).join(',')}))`;
  const memberContext = context(member);
  assert.deepEqual(
    memberContext.choices.members.map((fragment) => fragment.proof.id),
    [member],
  );
  assert.equal(memberContext.choices.vendors, null);
  assert.equal(
    run(
      auth(
        `select count(*) from public.profiles where id=${literal(owner)}`,
        member,
      ),
    ),
    '0',
  );
  assert.equal(run(auth('select count(*) from public.vendors', member)), '0');
  const kept = prepare(
    'snag_assign',
    active.result.id,
    { assigned_to: owner, vendor_id: '' },
    member,
    memberContext,
  );
  assert.equal(kept.source.fragments.member.proof.origin, 'kept');
  assert.equal(kept.source.fragments.member.body.label, null);
  await commit(kept);
  const keptVendor = prepare(
    'snag_assign',
    resultA.result.id,
    { assigned_to: '', vendor_id: vendor },
    member,
    memberContext,
  );
  assert.equal(keptVendor.source.fragments.vendor.proof.origin, 'kept');
  assert.equal(keptVendor.source.fragments.vendor.body.label, null);
  await commit(keptVendor);
  const inaccessible = prepare(
    'snag_assign',
    active.result.id,
    { assigned_to: owner, vendor_id: '' },
    member,
  );
  inaccessible.command = {
    ...inaccessible.command,
    values: { assigned_to: owner, vendor_id: vendor },
    target: {
      ...inaccessible.command.target,
      selection: {
        ...inaccessible.command.target.selection,
        vendor: context().choices.vendors.find((x) => x.proof.id === vendor)
          .proof,
      },
    },
  };
  expectHeld(inaccessible, /reference changed/);
  pass(
    'current snag-read and action grants stay independent of member and vendor directories while exact kept IDs do not disclose peer labels',
  );
  const independentTransition = prepare(
    'snag_in_progress',
    active.result.id,
    { resolution: '', verification: '' },
    member,
  );
  run(
    `update public.profiles set status='suspended' where id=${literal(owner)}`,
  );
  const ineligibleContext = context(member);
  const ineligibleIdentity = {
    operation: 'snag_assign',
    projectId: project,
    mode: 'record',
    recordId: active.result.id,
  };
  const ineligibleValues = { assigned_to: owner, vendor_id: '' };
  const ineligibleReview = model.reviewOperationSnag(
    ineligibleContext,
    ineligibleIdentity,
    ineligibleValues,
  );
  assert.equal(
    model.operationSnagReviewBelongs(ineligibleIdentity, ineligibleReview),
    true,
  );
  assert.equal(ineligibleReview.fragments.member, null);
  assert.throws(() =>
    model.operationSnagSubmission(
      ineligibleIdentity,
      ineligibleValues,
      ineligibleReview,
    ),
  );
  await commit(independentTransition);
  run(`update public.profiles set status='active' where id=${literal(owner)}`);
  const memberCreation = prepare(
      'snag_create',
      null,
      { title: 'Member receipt recovery' },
      member,
    ),
    memberReceipt = await commit(memberCreation);
  run(permissions(['snag.create'], false));
  assert.deepEqual(
    json(sql(memberCreation), member),
    json(sql(memberCreation, 'receipt_read'), member),
  );
  const noWrite = context(member);
  assert.equal(noWrite.creation.canCreate, false);
  run(permissions(['snag.view'], false));
  assert.throws(
    () => json(sql(memberCreation, 'receipt_read'), member),
    /42501/,
  );
  run(permissions(['snag.view', 'snag.create'], true));
  assert.equal(
    json(sql(memberCreation, 'receipt_read'), member).result.id,
    memberReceipt.result.id,
  );
  assert.equal(json(sql(memberCreation, 'receipt_read'), owner), null);
  const removedRecordReceipt = JSON.parse(
    run(
      `begin;set local request.jwt.claim.sub=${literal(member)};delete from public.project_snags where id=${literal(memberReceipt.result.id)};set local role authenticated;${sql(memberCreation, 'receipt_read')};rollback;`,
    ),
  );
  assert.deepEqual(
    removedRecordReceipt,
    json(sql(memberCreation, 'receipt_read'), member),
  );
  const permissionAba = prepare('snag_create', null, {}, member);
  run(permissions(['snag.create'], false));
  run(permissions(['snag.create'], true));
  expectHeld(permissionAba, /authority changed/);
  run(permissions(['execution.view'], false));
  const snagOnlyContext = context(member);
  assert.equal(snagOnlyContext.access.view, true);
  assert.equal(snagOnlyContext.creation.canCreate, true);
  assert.deepEqual(snagOnlyContext.choices.members, []);
  await commit(
    prepare(
      'snag_create',
      null,
      { title: 'Independent snag permission' },
      member,
      snagOnlyContext,
    ),
  );
  run(permissions(['execution.view'], true));
  pass(
    'transitions ignore obsolete assignee eligibility and receipt-first recovery preserves current independent read after write loss without crossing actors',
  );
  const history = await commit(
    prepare('snag_create', null, { title: 'Historical fields' }),
  );
  run(
    `update public.project_snags set title=repeat('h',22000),description=repeat('d',24000),resolution=repeat('r',23000),verification=repeat('v',21000)where id=${literal(history.result.id)}`,
  );
  const historical = await commit(
    prepare('snag_in_progress', history.result.id, {
      resolution: '',
      verification: '',
    }),
  );
  assert.equal(historical.result.record.title.length, 22000);
  assert.equal(historical.result.record.description.length, 24000);
  assert.equal(historical.result.record.resolution.length, 23000);
  assert.equal(historical.result.record.verification.length, 21000);
  pass(
    'legal historical text exceeds new form limits and survives exact blank-evidence updates without truncation or reconstruction',
  );
  const maximalVersionContext = JSON.parse(
    run(
      `begin;set local request.jwt.claim.sub=${literal(owner)};update public.project_snags set version=2147483647 where id=${literal(history.result.id)};set local role authenticated;select public.operation_snag_context(${literal(org)},${literal(project)});rollback;`,
    ),
  );
  const maximalVersion = parseContext(maximalVersionContext);
  assert.equal(maximalVersion.access.complete, true);
  assert.deepEqual(
    maximalVersion.records.find(
      (entry) => entry.record.id === history.result.id,
    ).actions,
    [],
  );
  contexts++;
  evidence.push({
    actor: owner,
    organization: org,
    project,
    context: maximalVersionContext,
    scenario: 'max_version_read_only',
    rolledBackFixture: true,
  });
  exportEvidence();
  const readiness = () =>
    JSON.parse(
      run(
        `select jsonb_build_object('plan',(select jsonb_build_array(gate_generation,gate_version)from private.operation_plan_project_sources where organization_id=${literal(org)} and project_id=${literal(project)}),'handover',(select jsonb_build_array(generation,version)from private.operation_handover_project_sources where organization_id=${literal(org)} and project_id=${literal(project)}),'feed',(select to_jsonb(x)from private.mobile_project_feed_heads x where organization_id=${literal(org)} and project_id=${literal(project)}))`,
      ),
    );
  let readinessPrior = readiness();
  const readinessRecord = await commit(prepare());
  let readinessNext = readiness();
  for (const key of ['plan', 'handover', 'feed'])
    assert.notDeepEqual(readinessPrior[key], readinessNext[key]);
  readinessPrior = readinessNext;
  await commit(prepare('snag_in_progress', readinessRecord.result.id));
  readinessNext = readiness();
  for (const key of ['plan', 'handover', 'feed'])
    assert.notDeepEqual(readinessPrior[key], readinessNext[key]);
  pass(
    'snag creation and record updates retain existing operations plan handover readiness and project-feed invalidation without adding plan target axes',
  );
  const handoverTemplate = run(
    `select id from public.handover_templates where organization_id=${literal(org)} and active order by id limit 1`,
  );
  assert.ok(handoverTemplate);
  const beforeDraft = prepare('snag_create');
  const handover = run(
    auth(
      `select public.operations_handover(${literal(org)},'create',${value({ plan_id: plan, template_id: handoverTemplate })})`,
    ),
  );
  assert.equal(context().creation.context, beforeDraft.command.target.context);
  run(
    auth(
      `select public.operations_handover(${literal(org)},'save',jsonb_build_object('id',${literal(handover)},'version',1,'results',(select jsonb_agg(jsonb_build_object('key',x->'key','result','not_checked','note',''))from public.handover_records h cross join jsonb_array_elements(h.checklist)x where h.id=${literal(handover)})))`,
    ),
  );
  await commit(beforeDraft);
  const beforeApproved = prepare('snag_create');
  // This historical physical fixture changes exactly the canonical EXISTS
  // predicate. The retained writer itself remains operations_snag.
  run(
    `update public.handover_records set status='approved',approved_by=${literal(owner)},approved_at=now(),version=version+1 where id=${literal(handover)}`,
  );
  expectHeld(beforeApproved, /authority changed/);
  const privateCreate = prepare(
    'snag_create',
    null,
    { title: 'After approved handover' },
    member,
  );
  assert.equal(
    run(
      auth(
        `select count(*) from public.handover_records where id=${literal(handover)}`,
        member,
      ),
    ),
    '0',
  );
  assert.equal(
    JSON.stringify(privateCreate.context.creation).includes('nonce'),
    false,
  );
  assert.equal(
    JSON.stringify(privateCreate.context.creation).includes('inputsText'),
    false,
  );
  const afterApproved = await commit(privateCreate);
  assert.equal(afterApproved.result.record.post_handover, true);
  assert.deepEqual(
    JSON.parse(afterApproved.result.postHandoverWitness.inputsText),
    { post_handover: true },
  );
  assert.notEqual(
    afterApproved.result.postHandoverWitness.nonce,
    first.result.postHandoverWitness.nonce,
  );
  assert.throws(
    () =>
      run(`delete from public.handover_records where id=${literal(handover)}`),
    /Execution history cannot be deleted/,
  );
  run(
    `begin;set local request.jwt.claim.sub=${literal(owner)};set local business_os.test_reset_org=${literal(org)};update public.customers set display_name='TEST ONLY — '||display_name where organization_id=${literal(org)} and display_name not like 'TEST ONLY — %';delete from public.handover_records where id=${literal(handover)};commit;`,
  );
  assert.notEqual(
    context().creation.postHandoverCommitment.sha256,
    beforeApproved.context.creation.postHandoverCommitment.sha256,
  );
  expectHeld(beforeApproved, /authority changed/);
  const afterHandoverRemoval = await commit(
    prepare('snag_create', null, { title: 'New private handover epoch' }),
  );
  assert.equal(afterHandoverRemoval.result.record.post_handover, false);
  assert.notEqual(
    afterHandoverRemoval.result.postHandoverWitness.nonce,
    first.result.postHandoverWitness.nonce,
  );
  assert.notEqual(
    afterHandoverRemoval.result.postHandoverWitness.nonce,
    afterApproved.result.postHandoverWitness.nonce,
  );
  evidence.push({
    actor: owner,
    organization: org,
    project,
    scenario: 'private_nonce_rotation',
    diagnostics: {
      initialFalse: true,
      approvedTrue: true,
      removedFalse: true,
      distinctEpochNonces: true,
    },
  });
  exportEvidence();
  run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    do $rollover$ declare previous_nonce text;previous_generation uuid;h uuid;e private.operation_snag_sources;begin
      select nonce,generation into previous_nonce,previous_generation from private.operation_snag_sources where organization_id=${literal(org)}and kind='handover'and id=${literal(project)};
      update private.operation_snag_sources set version=2147483647 where organization_id=${literal(org)}and kind='handover'and id=${literal(project)};
      h=public.operations_handover(${literal(org)},'create',jsonb_build_object('plan_id',${literal(plan)},'template_id',${literal(handoverTemplate)}));
      update public.handover_records set status='approved'where id=h;
      select * into e from private.operation_snag_sources where organization_id=${literal(org)}and kind='handover'and id=${literal(project)};
      if e.version<>1 or e.generation=previous_generation or e.nonce=previous_nonce then raise exception 'Handover rollover must replace both generation and private nonce';end if;
    end$rollover$;rollback;`);
  pass(
    'creation binds approved-handover membership and ABA privately while draft handover edits remain independent',
  );
  const corruptTarget = prepare('snag_in_progress', resultA.result.id),
    corruptBefore = record(resultA.result.id);
  const auditBefore = run(
    `select count(*) from public.audit_logs where organization_id=${literal(org)}`,
  );
  for (const mode of ['row', 'event', 'audit', 'receipt']) {
    const table =
      mode === 'row'
        ? 'public.project_snags'
        : mode === 'event'
          ? 'public.project_execution_events'
          : mode === 'audit'
            ? 'public.audit_logs'
            : 'private.operation_snag_receipts';
    const functionBody =
      mode === 'row'
        ? "new.title='Injected wrong title';return new;"
        : mode === 'event'
          ? "new.note='Injected wrong event';return new;"
          : "raise exception 'Injected deferred receipt failure' using errcode='40001';";
    const trigger =
      mode === 'receipt'
        ? `create constraint trigger snag_fault after update on ${table} deferrable initially deferred for each row execute function pg_temp.snag_fault();`
        : `create trigger snag_fault before ${mode === 'row' ? 'update' : 'insert'} on ${table} for each row execute function pg_temp.snag_fault();`;
    assert.throws(
      () =>
        run(
          `begin;set local request.jwt.claim.sub=${literal(owner)};create function pg_temp.snag_fault()returns trigger language plpgsql as $$begin ${functionBody}end$$;${trigger}${sql(corruptTarget)};commit;`,
        ),
      /40001/,
    );
    assert.deepEqual(record(resultA.result.id), corruptBefore);
    assert.equal(
      run(
        `select count(*) from public.audit_logs where organization_id=${literal(org)}`,
      ),
      auditBefore,
    );
    assert.equal(
      run(
        `select count(*) from private.operation_snag_receipts where submission_id=${literal(corruptTarget.submissionId)}`,
      ),
      '0',
    );
  }
  assert.throws(
    () =>
      run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    do $copy$ begin execute replace(pg_get_functiondef('public.operations_snag(uuid,text,jsonb)'::regprocedure),'public.operations_snag(','pg_temp.snag_original(');end$copy$;
    create or replace function public.operations_snag(p_organization_id uuid,p_operation text,p_input jsonb)returns uuid language plpgsql security definer set search_path='' as $$begin perform pg_temp.snag_original(p_organization_id,p_operation,p_input);return ${literal(resultB.result.id)}::uuid;end$$;
    ${sql(corruptTarget)};commit;`),
    /exact original snag was not acknowledged/,
  );
  assert.deepEqual(record(resultA.result.id), corruptBefore);
  assert.equal(
    run(
      `select count(*) from private.operation_snag_receipts where submission_id=${literal(corruptTarget.submissionId)}`,
    ),
    '0',
  );
  assert.throws(
    () => run(auth('select * from private.operation_snag_receipts')),
    /permission denied/,
  );
  assert.throws(
    () =>
      run(
        `update private.operation_snag_receipts set original='{}' where submission_id=${literal(created.submissionId)}`,
      ),
    /immutable/,
  );
  assert.throws(
    () =>
      run(
        `delete from private.operation_snag_receipts where submission_id=${literal(created.submissionId)}`,
      ),
    /retained/,
  );
  pass(
    'wrong physical rows events and deferred receipt persistence roll back all effects and private originals remain unreadable and immutable',
  );
  const replayFixture = async (fixture) => {
    const c = parseContext(fixture.context),
      original = fixture.original,
      identity = {
        operation: original.operation,
        projectId: original.projectId,
        mode: original.operation === 'snag_create' ? 'creation' : 'record',
        recordId: original.target.snagId ?? randomUUID(),
      };
    const review = model.reviewOperationSnag(c, identity, original.values),
      ready = model.operationSnagSubmission(identity, original.values, review);
    assert.deepEqual(ready.command, original);
    contexts++;
    evidence.push({
      actor: fixture.actor ?? owner,
      organization: org,
      project: original.projectId,
      scenario: fixture.scenario,
      context: fixture.context,
      diagnostics: fixture.diagnostics,
      rolledBackFixture: true,
    });
    await confirmed(
      {
        actor: fixture.actor ?? owner,
        organization: org,
        project: original.projectId,
        identity,
        values: original.values,
        review,
        ...ready,
        submissionId: fixture.receipt.submission_id,
        scenario: fixture.scenario,
        rolledBackFixture: true,
      },
      fixture.receipt,
    );
  };
  const nearBudget = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    create temporary table snag_capacity_fixture(payload jsonb)on commit drop;
    do $fixture$ declare v_id uuid;c jsonb;t jsonb;raw jsonb;receipt jsonb;submission uuid=gen_random_uuid();padding integer;overflow_context jsonb;begin
      v_id=public.operations_snag(${literal(org)},'create',jsonb_build_object('project_id',${literal(project)},'title','Historical near-budget snag','description','','priority','low'));
      c=public.operation_snag_context(${literal(org)},${literal(project)});padding=950000-octet_length(c::text);
      if padding<500000 then raise exception 'Capacity fixture inventory unexpectedly large';end if;
      update public.project_snags set description=repeat('x',padding)where project_snags.id=v_id;
      c=public.operation_snag_context(${literal(org)},${literal(project)});
      if c->'access'->'complete' is distinct from 'true'::jsonb then raise exception 'Near-budget source must be complete';end if;
      select a->'target' into t from jsonb_array_elements(c->'records')r cross join jsonb_array_elements(r->'actions')a where r->'record'->>'id'=v_id::text and a->>'operation'='snag_in_progress';
      raw=jsonb_build_object('status','in_progress','resolution','','verification','');receipt=public.operation_snag_commit(${literal(org)},${literal(project)},'snag_in_progress',t,raw,submission);
      update public.project_snags set description=repeat('x',1048577)where project_snags.id=v_id;overflow_context=public.operation_snag_context(${literal(org)},${literal(project)});
      if overflow_context->'access'->'complete' is distinct from 'false'::jsonb then raise exception 'Oversized physical row must hold the complete workspace';end if;
      if public.operation_snag_receipt_read(${literal(org)},${literal(project)},'snag_in_progress',t,raw,submission) is distinct from receipt then raise exception 'Receipt recovery must ignore later oversized row state';end if;
      insert into snag_capacity_fixture values(jsonb_build_object('scenario','near_budget_historical_body','context',c,'receipt',receipt,'overflowContext',overflow_context,'original',jsonb_build_object('operation','snag_in_progress','projectId',${literal(project)},'target',t,'values',raw),
        'diagnostics',jsonb_build_object('contextJsonbBytes',octet_length(c::text),'receiptJsonbBytes',octet_length(receipt::text),'historicalCodepoints',padding)));
    end$fixture$;set constraints all immediate;select payload from snag_capacity_fixture;rollback;`),
  );
  await replayFixture(nearBudget);
  assert.equal(parseContext(nearBudget.overflowContext).access.complete, false);
  contexts++;
  evidence.push({
    actor: owner,
    organization: org,
    project,
    context: nearBudget.overflowContext,
    scenario: 'physical_row_byte_cap',
    rolledBackFixture: true,
  });
  exportEvidence();
  pass(
    'a complete near-one-MiB historical snag source yields exact unchanged large-field receipts without truncation or reconstruction',
  );
  const unchangedBeforeOverflow = prepare('snag_create');
  const overflow = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into public.project_snags(organization_id,project_id,number,title,priority)select ${literal(org)},${literal(project)},'SNAG-CAP-'||n,'Bounded inventory row '||n,'low' from generate_series(1,501)n;
    create temporary table snag_overflow_fixture(payload jsonb)on commit drop;
    insert into snag_overflow_fixture select jsonb_build_object('context',public.operation_snag_context(${literal(org)},${literal(project)}),'receipt',public.operation_snag_commit(${literal(org)},${literal(project)},'snag_create',${value(unchangedBeforeOverflow.command.target)},${value(unchangedBeforeOverflow.command.values)},${literal(unchangedBeforeOverflow.submissionId)}));
    set constraints all immediate;select payload from snag_overflow_fixture;rollback;`),
  );
  assert.equal(parseContext(overflow.context).access.complete, false);
  assert.deepEqual(parseContext(overflow.context).records, []);
  assert.deepEqual(parseContext(overflow.context).choices, {
    members: null,
    vendors: null,
  });
  contexts++;
  evidence.push({
    actor: owner,
    organization: org,
    project,
    context: overflow.context,
    scenario: 'complete_inventory_cap',
    rolledBackFixture: true,
  });
  await confirmed(
    {
      ...unchangedBeforeOverflow,
      scenario: 'delivery_after_unselected_inventory_overflow',
      rolledBackFixture: true,
    },
    overflow.receipt,
  );
  pass(
    'complete inventory caps fail closed while an unchanged previously reviewed creation remains deliverable after unrelated inventory growth',
  );
  const selectedBeforeOverflow = prepare('snag_assign', active.result.id, {
    assigned_to: owner,
    vendor_id: '',
  });
  const vendorOverflow = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into public.vendors(organization_id,name,code)select ${literal(org)},'Selector cap vendor '||n,'SNAG-CAP-'||n from generate_series(1,501)n;
    create temporary table snag_vendor_overflow(payload jsonb)on commit drop;
    insert into snag_vendor_overflow select jsonb_build_object('context',public.operation_snag_context(${literal(org)},${literal(project)}),'receipt',public.operation_snag_commit(${literal(org)},${literal(project)},'snag_assign',${value(selectedBeforeOverflow.command.target)},${value(selectedBeforeOverflow.command.values)},${literal(selectedBeforeOverflow.submissionId)}));
    set constraints all immediate;select payload from snag_vendor_overflow;rollback;`),
  );
  assert.equal(parseContext(vendorOverflow.context).access.complete, false);
  contexts++;
  evidence.push({
    actor: owner,
    organization: org,
    project,
    context: vendorOverflow.context,
    scenario: 'complete_vendor_selector_cap',
    rolledBackFixture: true,
  });
  await confirmed(
    {
      ...selectedBeforeOverflow,
      scenario: 'delivery_after_unselected_vendor_overflow',
      rolledBackFixture: true,
    },
    vendorOverflow.receipt,
  );
  pass(
    'complete vendor selector limits never grant truncated choices or invalidate unchanged selected-reference delivery',
  );
  const parsedOutput = (result) =>
    JSON.parse(
      result.output.split(/\r?\n/).find((line) => line.startsWith('{')) ??
        'null',
    );
  const successful = (result) => {
    assert.equal(result.code, 0, result.error);
    assert.doesNotMatch(result.error, /deadlock detected|40P01/);
  };
  const competing = async (
    label,
    p,
    holderSql,
    { finish = 'commit', held = false, holderOriginal = null } = {},
  ) => {
    const holder = session(holderSql, label + ' holder', owner, true);
    await holder.ready();
    const waiter = session(sql(p), label + ' waiter', p.actor);
    await waiting(waiter, holder);
    holder.finish(finish);
    const [firstResult, nextResult] = await Promise.all([
      holder.done,
      waiter.done,
    ]);
    successful(firstResult);
    if (held) {
      assert.notEqual(nextResult.code, 0);
      assert.match(nextResult.error, /40001|42501/);
      assert.doesNotMatch(nextResult.error, /deadlock detected|40P01/);
      assert.equal(
        run(
          `select count(*)from private.operation_snag_receipts where actor_id=${literal(p.actor)} and submission_id=${literal(p.submissionId)}`,
        ),
        '0',
      );
    } else {
      successful(nextResult);
      await confirmed(p, parsedOutput(nextResult));
    }
    if (holderOriginal && finish === 'commit')
      await confirmed(holderOriginal, parsedOutput(firstResult));
    competingCases++;
    return { holder: firstResult, waiter: nextResult };
  };
  const orgLock = `reset role;select 1 from public.organizations where id=${literal(org)} for update;`;
  const duplicate = prepare('snag_create', null, {
    title: 'Competing exact original',
  });
  const duplicateRace = await competing(
    'exact original',
    duplicate,
    sql(duplicate),
  );
  assert.deepEqual(
    parsedOutput(duplicateRace.holder),
    parsedOutput(duplicateRace.waiter),
  );
  const rolledBack = prepare('snag_create', null, {
    title: 'Rolled back original retry',
  });
  await competing('rollback original', rolledBack, sql(rolledBack), {
    finish: 'rollback',
  });
  const originalFirst = prepare('snag_create', null, {
      title: 'Immutable competing original',
    }),
    changedWaiter = {
      ...originalFirst,
      command: {
        ...originalFirst.command,
        values: {
          ...originalFirst.command.values,
          title: 'Changed while waiting',
        },
      },
    };
  // A changed original correctly sees the first receipt, so its reservation
  // remains present under the immutable original rather than being duplicated.
  {
    const holder = session(
      sql(originalFirst),
      'changed original holder',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(sql(changedWaiter), 'changed original waiter');
    await waiting(waiter, holder);
    holder.finish('commit');
    const [a, b] = await Promise.all([holder.done, waiter.done]);
    successful(a);
    assert.notEqual(b.code, 0);
    assert.match(b.error, /original snag change changed/);
    await confirmed(originalFirst, parsedOutput(a));
    competingCases++;
  }
  const siblingContext = context(),
    sibling1 = prepare(
      'snag_create',
      null,
      { title: 'Sibling one' },
      owner,
      siblingContext,
    ),
    sibling2 = prepare(
      'snag_create',
      null,
      { title: 'Sibling two' },
      owner,
      siblingContext,
    );
  await competing('independent sibling originals', sibling2, sql(sibling1), {
    holderOriginal: sibling1,
  });
  const racedRecord = await commit(
    prepare('snag_create', null, { title: 'Competing record' }),
  );
  const recordFirst = prepare('snag_assign', racedRecord.result.id, {
      assigned_to: owner,
      vendor_id: '',
    }),
    recordSecond = { ...recordFirst, submissionId: randomUUID() };
  await competing('two originals one record', recordSecond, sql(recordFirst), {
    held: true,
    holderOriginal: recordFirst,
  });
  const unrelatedPending = prepare('snag_create', null, {
    title: 'Unrelated canonical record survives',
  });
  await competing(
    'unrelated canonical record',
    unrelatedPending,
    `select public.operations_snag(${literal(org)},'assign',${value({ id: racedRecord.result.id, version: 2, assigned_to: owner })})`,
  );
  const recordPending = prepare('snag_assign', racedRecord.result.id, {
    assigned_to: owner,
    vendor_id: '',
  });
  await competing(
    'selected canonical record',
    recordPending,
    `select public.operations_snag(${literal(org)},'assign',${value({ id: racedRecord.result.id, version: 3, vendor_id: vendor })})`,
    { held: true },
  );
  const vendorVersion = Number(
    run(`select version from public.vendors where id=${literal(vendor)}`),
  );
  const vendorPending = prepare('snag_assign', racedRecord.result.id, {
    assigned_to: '',
    vendor_id: vendor,
  });
  await competing(
    'selected canonical vendor',
    vendorPending,
    `select public.execution_configure(${literal(org)},'vendors',${value({ id: vendor, version: vendorVersion, name: 'Concurrent vendor change' })})`,
    { held: true },
  );
  const memberPending = prepare('snag_assign', racedRecord.result.id, {
    assigned_to: owner,
    vendor_id: '',
  });
  await competing(
    'selected member label',
    memberPending,
    orgLock +
      `update public.profiles set full_name='Concurrent selected member' where id=${literal(owner)}`,
    { held: true },
  );
  run(
    `update public.profiles set full_name=${literal(oldLabel)} where id=${literal(owner)}`,
  );
  const permissionPending = prepare(
    'snag_create',
    null,
    { title: 'Current permission race' },
    member,
  );
  await competing(
    'current write permission',
    permissionPending,
    orgLock + permissions(['snag.create'], false),
    { held: true },
  );
  run(permissions(['snag.create'], true));
  const handoverRaceId = run(
    auth(
      `select public.operations_handover(${literal(org)},'create',${value({ plan_id: plan, template_id: handoverTemplate })})`,
    ),
  );
  const handoverRollback = prepare('snag_create', null, {
    title: 'Handover rollback source',
  });
  const approvePhysical =
    orgLock +
    `update public.handover_records set status='approved',version=version+1,approved_by=${literal(owner)},approved_at=now()where id=${literal(handoverRaceId)}`;
  await competing(
    'handover dependency rollback',
    handoverRollback,
    approvePhysical,
    { finish: 'rollback' },
  );
  const handoverPending = prepare('snag_create', null, {
    title: 'Handover approval source',
  });
  await competing(
    'handover dependency commit',
    handoverPending,
    approvePhysical,
    { held: true },
  );
  const vendorRollback = prepare('snag_assign', racedRecord.result.id, {
    assigned_to: '',
    vendor_id: vendor,
  });
  await competing(
    'selected vendor rollback',
    vendorRollback,
    orgLock +
      `update public.vendors set name='Rolled back vendor label'where id=${literal(vendor)}`,
    { finish: 'rollback' },
  );
  const rowAba = prepare('snag_assign', racedRecord.result.id, {
      assigned_to: '',
      vendor_id: vendor,
    }),
    priorTitle = record(racedRecord.result.id).title;
  await competing(
    'record body ABA',
    rowAba,
    orgLock +
      `update public.project_snags set title='Transient row body'where id=${literal(racedRecord.result.id)};update public.project_snags set title=${literal(priorTitle)}where id=${literal(racedRecord.result.id)}`,
    { held: true },
  );
  const rowFirst = async (label, p, lockSql) => {
    const holder = session(
      'reset role;' + lockSql,
      label + ' row-first holder',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(sql(p), label + ' row-first retained', p.actor),
      result = await waiter.done;
    assert.notEqual(result.code, 0);
    assert.match(result.error, /40001/);
    assert.doesNotMatch(result.error, /deadlock detected|40P01/);
    holder.assertOpen();
    holder.finish('rollback');
    successful(await holder.done);
    competingCases++;
    assert.equal(
      run(
        `select count(*)from private.operation_snag_receipts where actor_id=${literal(p.actor)} and submission_id=${literal(p.submissionId)}`,
      ),
      '0',
    );
  };
  await rowFirst(
    'project',
    prepare(),
    `select 1 from public.projects where id=${literal(project)}for update`,
  );
  await rowFirst(
    'snag',
    prepare('snag_assign', racedRecord.result.id, {
      assigned_to: owner,
      vendor_id: '',
    }),
    `select 1 from public.project_snags where id=${literal(racedRecord.result.id)}for update`,
  );
  await rowFirst(
    'vendor',
    prepare('snag_assign', racedRecord.result.id, {
      assigned_to: '',
      vendor_id: vendor,
    }),
    `select 1 from public.vendors where id=${literal(vendor)}for update`,
  );
  await rowFirst(
    'selected profile',
    prepare('snag_assign', racedRecord.result.id, {
      assigned_to: owner,
      vendor_id: '',
    }),
    `select 1 from public.profiles where id=${literal(owner)}for update`,
  );
  await rowFirst(
    'handover',
    prepare(),
    `select 1 from public.handover_records where id=${literal(handoverRaceId)}for update`,
  );
  await rowFirst(
    'authority epoch',
    prepare(),
    `select 1 from private.operation_snag_company_sources where organization_id=${literal(org)}and kind='authority'and id=${literal(org)}for update`,
  );
  pass(
    'real competing originals selected writers rollback waiters and row-first lock inversions retain exact outcomes without deadlocks',
  );
  const resetFixture = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    create temporary table snag_reset_fixture(payload jsonb)on commit drop;
    do $reset$ declare preview jsonb;outcome jsonb;customer uuid;p uuid;company_count bigint;c jsonb;t jsonb;raw jsonb;receipt jsonb;submission uuid=gen_random_uuid();begin
      update public.customers set display_name='TEST ONLY — '||display_name where organization_id=${literal(org)}and display_name not like 'TEST ONLY — %';
      select count(*)into company_count from private.operation_snag_company_sources where organization_id=${literal(org)};
      preview=public.owner_test_data_reset_preview(${literal(org)});outcome=public.owner_test_data_reset_execute(${literal(org)},'RESET '||(select name from public.organizations where id=${literal(org)}),preview->>'signature');
      if outcome->'success' is distinct from 'true'::jsonb or (select count(*)from private.operation_snag_company_sources where organization_id=${literal(org)})<company_count then raise exception 'Reset must retain company snag authority';end if;
      if exists(select 1 from private.operation_snag_receipts where organization_id=${literal(org)}) or exists(select 1 from private.operation_snag_vendor_sources where organization_id=${literal(org)})then raise exception 'Reset must clear only business snag evidence';end if;
      insert into public.customers(organization_id,display_name)values(${literal(org)},'TEST ONLY — Snag after actual reset')returning id into customer;
      insert into public.projects(organization_id,customer_id,name,code,assigned_user_id)values(${literal(org)},customer,'After guarded snag reset','AFTER-SNAG-RESET',${literal(owner)})returning id into p;
      c=public.operation_snag_context(${literal(org)},p);if c->'access'->'complete' is distinct from 'true'::jsonb then raise exception 'Fresh project requires complete snag authority';end if;
      t=jsonb_build_object('snagId',null,'version',0,'context',c->'creation'->'context','selection',null);raw=jsonb_build_object('project_id',p,'title','After actual owner reset','description','','priority','low');
      receipt=public.operation_snag_commit(${literal(org)},p,'snag_create',t,raw,submission);
      insert into snag_reset_fixture values(jsonb_build_object('scenario','owner_reset_future_project','context',c,'receipt',receipt,'original',jsonb_build_object('operation','snag_create','projectId',p,'target',t,'values',raw),
        'diagnostics',jsonb_build_object('resetSucceeded',outcome->'success','deletedRows',outcome->'deleted_rows','companySourcesBefore',company_count,'companySourcesAfter',(select count(*)from private.operation_snag_company_sources where organization_id=${literal(org)}),'contextJsonbBytes',octet_length(c::text),'receiptJsonbBytes',octet_length(receipt::text))));
    end$reset$;set constraints all immediate;select payload from snag_reset_fixture;rollback;`),
  );
  await replayFixture(resetFixture);
  pass(
    'a real owner business-data reset preserves company authority clears business references and receipts and immediately accepts a new-project retained snag',
  );
  passed(
    competingCases +
      ' real competing PostgreSQL session cases including ' +
      lockWaits +
      ' observed lock waits completed without deadlocks',
  );
  console.log(
    JSON.stringify({
      groups,
      contexts,
      canonicalCommands,
      exactReceipts,
      competingCases,
      lockWaits,
      evidenceEntries: evidence.length,
      project,
      plan,
    }),
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  run('drop database if exists "' + database + '" with (force)', base);
  rmSync(schemaDirectory, { recursive: true, force: true });
}
