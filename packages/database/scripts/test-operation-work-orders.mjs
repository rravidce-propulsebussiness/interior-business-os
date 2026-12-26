import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');

const database = 'operation_work_orders_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'work_order_' + randomUUID();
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
    ['packages/database/scripts/verify.mjs', '--initialize-only'],
    {
      encoding: 'utf8',
      timeout: 600000,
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
  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
      /rollback;\s*$/i,
      '',
    ),
    operations = readFileSync(file('tests/operations.sql'), 'utf8'),
    boundary = " perform public.operations_plan(org,'approve'";
  assert.ok(operations.includes(boundary));
  run(
    execution +
      operations.slice(0, operations.indexOf(boundary)) +
      'end$$;commit;',
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb',
    json = (sql, actor = owner) => JSON.parse(run(auth(sql, actor)) || 'null');
  const project = run(
    "select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'",
  );
  const plan = run(
      `select id from public.execution_plans where organization_id=${literal(org)} and project_id=${literal(project)}`,
    ),
    vendor = run(
      `select id from public.vendors where organization_id=${literal(org)} and status='active' order by id limit 1`,
    );
  assert.ok(vendor);
  run(
    auth(
      `select public.operations_save(${literal(org)},'vendor_execution_profiles',${value({ vendor_id: vendor, specialization: 'Retained work order fixture' })})`,
    ),
  );
  const context = (actor = owner) =>
    json(
      `select public.operation_work_order_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const rpc = (c, submission, lookup = false) =>
    `select public.operation_work_order_${lookup ? 'receipt_read' : 'commit'}(${literal(org)},${literal(c.projectId)},${literal(c.operation)},${value(c.target)},${value(c.values)},${literal(submission)})`;
  const fields = {
    work_order_create: [
      'plan_id',
      'vendor_id',
      'area_id',
      'title',
      'scope',
      'unit',
      'quantity',
      'agreed_amount',
      'planned_start',
      'planned_end',
      'notes',
    ],
    work_order_issue: [],
    work_order_cancel: ['reason'],
    work_order_progress: ['completed_percentage', 'accepted_percentage'],
    work_order_measure: ['quantity', 'area_id', 'measurement_date', 'note'],
    measurement_verify: ['reason'],
    measurement_reject: ['reason'],
    measurement_certify: ['reason'],
  };
  const prepare = (operation, id = null, extra = {}) => {
    const current = context();
    assert.equal(current.complete, true);
    const source = id
      ? current.sources.find((s) => s.target.targetId === id)
      : current.creation;
    assert.ok(source);
    const values = Object.fromEntries(fields[operation].map((f) => [f, '']));
    if (operation === 'work_order_create')
      Object.assign(values, {
        plan_id: plan,
        vendor_id: vendor,
        title: '  Exact original title  ',
        scope: '  Full work scope  ',
        unit: 'm²',
        quantity: '3.000000',
        agreed_amount: '1.00',
      });
    else if (operation === 'work_order_measure')
      Object.assign(values, {
        quantity: '1.000000',
        note: '  Exact measurement evidence  ',
      });
    else if (operation === 'work_order_progress')
      Object.assign(values, {
        completed_percentage: '75.000000',
        accepted_percentage: '50.000000',
      });
    else if (fields[operation].includes('reason'))
      values.reason = '  Reviewed decision  ';
    Object.assign(values, extra);
    return {
      command: { operation, projectId: project, target: source.target, values },
      source,
      context: current,
      submission: randomUUID(),
    };
  };
  const snapshot = () =>
    JSON.parse(
      run(
        `select jsonb_build_object('orders',(select coalesce(jsonb_agg(to_jsonb(x)order by id),'[]')from public.subcontractor_work_orders x where organization_id=${literal(org)}),'measurements',(select coalesce(jsonb_agg(to_jsonb(x)order by id),'[]')from public.work_measurements x where organization_id=${literal(org)}),'costs',(select coalesce(jsonb_agg(to_jsonb(x)order by id),'[]')from public.work_measurement_costs x where organization_id=${literal(org)}),'orderCosts',(select coalesce(jsonb_agg(to_jsonb(x)order by id),'[]')from public.subcontractor_work_order_costs x where organization_id=${literal(org)}),'receipts',(select coalesce(jsonb_agg(to_jsonb(x)order by submission_id),'[]')from private.operation_work_order_receipts x where organization_id=${literal(org)}),'events',(select count(*)from public.project_execution_events where organization_id=${literal(org)}),'audit',(select count(*)from public.audit_logs where organization_id=${literal(org)}),'sequences',(select coalesce(jsonb_agg(to_jsonb(x)order by kind,year),'[]')from private.finance_sequences x where organization_id=${literal(org)}))`,
      ),
    );
  const rejects = (sql, code = '40001', actor = owner) => {
    const r = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 40000,
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp(code + ':'), r.stderr);
    assert.doesNotMatch(r.stderr, /40P01:/);
  };
  const outcome = (r, code) => {
    if (code) {
      assert.notEqual(r.code, 0);
      assert.match(r.error, new RegExp(code + ':'), r.error);
    } else assert.equal(r.code, 0, r.error);
    assert.doesNotMatch(r.error, /40P01:/);
  };
  const resultOf = (r) =>
    JSON.parse(r.output.split(/\r?\n/).find((x) => x.startsWith('{')));
  const { build } = await import('esbuild');
  const bundle = await build({
    stdin: {
      contents:
        "export * as schema from './apps/business-app/src/app/dashboard/operations/operation-work-order-schema';export * as model from './apps/business-app/src/app/dashboard/operations/operation-work-order-model';",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  const { schema, model } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(bundle.outputFiles[0].text).toString('base64')
  );
  const publicReceipt = (r) => ({
    ok: true,
    submissionId: r.submission_id,
    operation: r.operation,
    projectId: r.project_id,
    target: r.target,
    values: r.values,
    result: r.result,
  });
  const parseContext = (c) => {
    const parsed = model.operationWorkOrderIndex({
      organizationId: org,
      projectId: project,
      actorId: c.actor_id,
      access: {
        schemaVersion: 1,
        complete: c.complete,
        view: true,
        submit: c.can_submit,
      },
      creation: c.creation,
      sources: c.sources,
      choices: c.choices,
      reason: c.reason,
    });
    assert.ok(parsed, JSON.stringify(c));
    return parsed;
  };
  const commit = (p) => {
    const r = json(rpc(p.command, p.submission));
    assert.equal(r.actor_id, owner);
    assert.deepEqual(r.values, p.command.values);
    assert.ok(
      schema.operationWorkOrderReceiptMatches(
        publicReceipt(r),
        p.command,
        p.submission,
        p.source,
      ),
      JSON.stringify(r),
    );
    parseContext(context());
    return r;
  };
  parseContext(context());
  const first = prepare('work_order_create'),
    beforeRead = snapshot();
  assert.equal(json(rpc(first.command, first.submission, true)), null);
  assert.deepEqual(snapshot(), beforeRead);
  passed(
    'complete sources and unknown receipts are read-only and satisfy the shared contract',
  );
  const created = commit(first),
    order = created.result.id;
  assert.equal(created.result.version, 1);
  const firstSnapshot = snapshot();
  assert.deepEqual(json(rpc(first.command, first.submission)), created);
  assert.deepEqual(snapshot(), firstSnapshot);
  assert.deepEqual(json(rpc(first.command, first.submission, true)), created);
  passed(
    'raw creation and canonical costs commit once with an immutable original receipt',
  );
  const issued = commit(prepare('work_order_issue', order));
  assert.equal(issued.result.version, 2);
  assert.ok(issued.result.record.document_snapshot);
  const progress = commit(prepare('work_order_progress', order));
  assert.equal(progress.result.status, 'partially_completed');
  const measured = commit(prepare('work_order_measure', order));
  assert.equal(measured.result.workOrder.version, 4);
  assert.equal(measured.result.version, 1);
  assert.equal(
    run(
      `select amount from public.work_measurement_costs where measurement_id=${literal(measured.result.id)}`,
    ),
    '0.33',
  );
  const verified = commit(prepare('measurement_verify', measured.result.id));
  assert.equal(verified.result.workOrder.version, 4);
  const certified = commit(prepare('measurement_certify', measured.result.id));
  assert.equal(certified.result.record.certified_by, owner);
  assert.equal(certified.result.workOrder.version, 4);
  const second = commit(prepare('work_order_measure', order));
  assert.equal(
    run(
      `select amount from public.work_measurement_costs where measurement_id=${literal(second.result.id)}`,
    ),
    '0.34',
  );
  const rejected = commit(prepare('measurement_reject', second.result.id));
  assert.equal(rejected.result.workOrder.version, 5);
  const third = commit(prepare('work_order_measure', order, { quantity: '2' }));
  assert.equal(
    run(
      `select amount from public.work_measurement_costs where measurement_id=${literal(third.result.id)}`,
    ),
    '0.67',
  );
  assert.deepEqual(json(rpc(first.command, first.submission, true)), created);
  const other = commit(prepare('work_order_create')),
    cancelled = commit(prepare('work_order_cancel', other.result.id));
  assert.equal(cancelled.result.status, 'cancelled');
  passed(
    'all eight actions preserve canonical rounding evidence documents and exact parent version effects',
  );
  const held = snapshot();
  for (const [operation, id, extra, code] of [
    ['work_order_create', null, { quantity: '1.' }, '22023'],
    ['work_order_create', null, { agreed_amount: '0.001' }, '22023'],
    ['work_order_create', null, { vendor_id: randomUUID() }, '22023'],
    ['work_order_measure', order, { quantity: '0' }, '23514'],
    ['work_order_measure', order, { quantity: '999' }, '23514'],
    ['work_order_measure', order, { measurement_date: '2026-02-29' }, '22008'],
  ]) {
    const p = prepare(operation, id, extra);
    rejects(rpc(p.command, p.submission), code);
    assert.deepEqual(snapshot(), held);
  }
  passed(
    'unfinished invalid out-of-scope and over-quantity commands reserve nothing and leave all effects unchanged',
  );
  const costDraft = commit(prepare('work_order_create'));
  const stale = prepare('work_order_issue', costDraft.result.id);
  run(
    `begin;update public.subcontractor_work_order_costs set unit_rate=unit_rate where work_order_id=${literal(costDraft.result.id)};commit;`,
  );
  rejects(rpc(stale.command, stale.submission));
  const fresh = prepare('work_order_create');
  const prior = snapshot();
  run(
    `create function private.reject_test_work_order_receipt()returns trigger language plpgsql as $$begin raise exception 'test receipt failure' using errcode='40001';end$$;create trigger reject_test_work_order_receipt before update on private.operation_work_order_receipts for each row execute function private.reject_test_work_order_receipt();`,
  );
  rejects(rpc(fresh.command, fresh.submission), '40001');
  assert.deepEqual(snapshot(), prior);
  run(
    'drop trigger reject_test_work_order_receipt on private.operation_work_order_receipts;drop function private.reject_test_work_order_receipt();',
  );
  passed(
    'private cost ABA invalidates review and receipt failure rolls back the entire canonical transaction',
  );
  const concurrent = prepare('work_order_create'),
    holder = session(
      rpc(concurrent.command, concurrent.submission),
      'same original',
      owner,
      true,
    );
  await holder.ready();
  const waiter = session(
    rpc(concurrent.command, concurrent.submission),
    'same original retry',
  );
  await waiting(waiter, holder);
  assert.equal(
    json(rpc(concurrent.command, concurrent.submission, true)),
    null,
  );
  holder.finish('commit');
  const h = await holder.done,
    w = await waiter.done;
  outcome(h);
  outcome(w);
  assert.deepEqual(resultOf(h), resultOf(w));
  passed(
    'competing same-original deliveries share one effect while uncertain receipt reads remain nonblocking',
  );
  const conflict = prepare('work_order_create'),
    a = session(
      rpc(conflict.command, conflict.submission),
      'uuid source',
      owner,
      true,
    );
  await a.ready();
  const b = session(
    rpc(
      {
        ...conflict.command,
        values: { ...conflict.command.values, title: 'different original' },
      },
      conflict.submission,
    ),
    'uuid replacement',
  );
  await waiting(b, a);
  a.finish('commit');
  outcome(await a.done);
  outcome(await b.done, '22023');
  passed(
    'concurrent UUID reuse cannot replace raw values or manufacture another original',
  );
  const x = prepare('work_order_create'),
    y = prepare('work_order_create'),
    xh = session(
      rpc(x.command, x.submission),
      'independent creation',
      owner,
      true,
    );
  await xh.ready();
  const yw = session(rpc(y.command, y.submission), 'independent creation two');
  await waiting(yw, xh);
  xh.finish('commit');
  outcome(await xh.done);
  outcome(await yw.done);
  passed(
    'independent creations serialize without collapsing their preparation identities',
  );
  const pending = prepare('work_order_create'),
    roll = session(
      rpc(pending.command, pending.submission),
      'rolled back writer',
      owner,
      true,
    );
  await roll.ready();
  const retry = session(
    rpc(pending.command, pending.submission),
    'rolled back retry',
  );
  await waiting(retry, roll);
  roll.finish('rollback');
  outcome(await roll.done);
  outcome(await retry.done);
  passed(
    'rolled back attempts leave no phantom receipt and a matching retry commits once',
  );
  const member = randomUUID(),
    role = randomUUID();
  run(
    `begin;insert into auth.users(id,email)values(${literal(member)},'work-order-read@example.test');insert into public.organization_memberships(organization_id,user_id,status)values(${literal(org)},${literal(member)},'active');insert into public.roles(id,organization_id,key,name)values(${literal(role)},${literal(org)},'work_order_read','Work order read');insert into public.role_permissions(organization_id,role_id,permission_id)select ${literal(org)},${literal(role)},id from public.permissions where key in('subcontractor.view','execution.view');insert into public.membership_roles(organization_id,membership_id,role_id)select ${literal(org)},id,${literal(role)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};insert into public.project_execution_members(organization_id,project_id,user_id)values(${literal(org)},${literal(project)},${literal(member)});commit;`,
  );
  const limited = context(member);
  assert.equal(limited.can_submit, false);
  assert.ok(limited.sources.every((s) => s.cost === null));
  assert.equal(json(rpc(first.command, first.submission, true), member), null);
  passed(
    'read-only actors receive no private costs or another actors original receipts',
  );
  const capacity = JSON.parse(
    run(
      `begin;insert into public.subcontractor_work_orders(organization_id,project_id,plan_id,vendor_id,number,title,scope,unit,quantity)select ${literal(org)},${literal(project)},${literal(plan)},${literal(vendor)},'CAP-'||g,'Capacity','Capacity scope','each','1'from generate_series(1,501)g;set local request.jwt.claim.sub=${literal(owner)};set local role authenticated;select public.operation_work_order_context(${literal(org)},${literal(project)});rollback;`,
    ),
  );
  assert.equal(capacity.complete, false);
  assert.deepEqual(capacity.sources, []);
  assert.equal(capacity.creation, null);
  parseContext(capacity);
  passed(
    'capacity overflow is explicit and never truncates an editable source',
  );
  if (process.argv.includes('--emit-fixtures'))
    console.log(
      JSON.stringify({
        scenario: 'work_orders_all_actions',
        context: context(),
        original: first.command,
        receipt: created,
      }),
    );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((s) => s.done));
  assert.match(database, /^operation_work_orders_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid)from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
