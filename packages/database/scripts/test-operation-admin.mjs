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
const database = 'operation_admin_' + randomUUID().replaceAll('-', '');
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
  if (result.error || result.status !== 0)
    throw new Error(
      String(result.error ?? '') +
        '\nstatus=' +
        result.status +
        ' signal=' +
        result.signal +
        '\n' +
        result.stderr,
    );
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
  join(tmpdir(), 'operation-admin-contract-'),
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
  const applicationName = 'admin_' + randomUUID();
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
    ['packages/database/scripts/verify.mjs', '--initialize-only'],
    {
      encoding: 'utf8',
      timeout: 300000,
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
        OPERATION_ADMIN_HARNESS_RUNNING: '1',
      },
    },
  );
  assert.equal(initialized.status, 0, initialized.stderr);
  if (process.argv.includes('--generate-types')) {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/generate-types.mjs'],
      {
        encoding: 'utf8',
        timeout: 60000,
        env: { ...process.env, TEST_DATABASE_URL: connection },
      },
    );
    assert.equal(result.status, 0, result.stderr);
  }
  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
    /rollback;\s*$/i,
    '',
  );
  const operations = readFileSync(file('tests/operations.sql'), 'utf8'),
    boundary = " perform public.operations_plan(org,'approve'";
  run(
    execution +
      operations.slice(0, operations.indexOf(boundary)) +
      'end$$;commit;',
  );
  const project = run(
    "select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'",
  );
  const actor = randomUUID(),
    member = randomUUID(),
    role = randomUUID();
  const permissions = [
    'execution.view',
    'execution.manage',
    'execution.view_all',
    'inventory.view',
    'inventory.view_all',
    'inventory.manage',
    'subcontractor.view',
    'subcontractor.manage',
    'vendor.view',
    'inspection.view',
    'inspection.manage_templates',
    'handover.view',
    'handover.create',
  ];
  run(
    `insert into auth.users(id,email) values(${literal(actor)},'admin-retained@example.test'),(${literal(member)},'admin-selected@example.test');insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},${literal(actor)},'active'),(${literal(org)},${literal(member)},'active');insert into public.roles(id,organization_id,key,name) values(${literal(role)},${literal(org)},'retained_admin','Retained admin');insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key in (${permissions.map(literal).join(',')});insert into public.membership_roles(organization_id,membership_id,role_id) select ${literal(org)},id,${literal(role)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(actor)};`,
  );
  const vendor = run(
    `select id from public.vendors where organization_id=${literal(org)} and status='active' order by id limit 1`,
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb';
  const json = (sql, who = actor) => JSON.parse(run(auth(sql, who)) || 'null');
  const context = (action, record = null, projectId = null, who = actor) =>
    json(
      `select public.operation_admin_context(${literal(org)},${literal(action)},${projectId ? literal(projectId) : 'null'},${record ? literal(record) : 'null'})`,
      who,
    );
  const rpc = (p, read = false, organization = org) =>
    `select public.operation_admin_${read ? 'receipt_read' : 'commit'}(${literal(organization)},${literal(p.command.operation)},${p.command.projectId ? literal(p.command.projectId) : 'null'},${value(p.command.target)},${value(p.command.values)},${literal(p.id)})`;
  const { build } = await import('esbuild');
  const built = await build({
    stdin: {
      contents:
        "export * from './apps/business-app/src/app/dashboard/operations/operation-admin-model';",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  const compiled = join(schemaDirectory, 'contract.mjs');
  writeFileSync(compiled, built.outputFiles[0].text);
  const model = await import(pathToFileURL(compiled).href);
  const capture = () =>
    run(
      `select jsonb_build_object('receipts',(select coalesce(jsonb_agg(to_jsonb(t) order by submission_id),'[]')from private.operation_admin_receipts t),'members',(select jsonb_agg(to_jsonb(t)order by id)from public.project_execution_members t),'locations',(select jsonb_agg(to_jsonb(t)order by id)from public.inventory_locations t),'vendors',(select jsonb_agg(to_jsonb(t)order by id)from public.vendor_execution_profiles t),'inspections',(select jsonb_agg(to_jsonb(t)order by id)from public.inspection_templates t),'handovers',(select jsonb_agg(to_jsonb(t)order by id)from public.handover_templates t),'events',(select count(*) from public.project_execution_events),'financial',jsonb_build_array((select count(*)from public.payments),(select count(*)from public.receipts),(select count(*)from public.invoices)))`,
    );
  const reject = (sql, who = actor) => {
    const before = capture();
    assert.throws(() => run(auth(sql, who)));
    assert.equal(
      capture(),
      before,
      'A rejected original must roll back all canonical/receipt effects',
    );
  };
  const prepare = (action, values, record = null, projectId = null) => {
    const source = context(action, record, projectId);
    model.operationAdminContextSchema.parse(source);
    const command = {
      operation: action,
      projectId,
      target: source.target,
      values,
    };
    model.operationAdminInput(command);
    model.operationAdminReferences(source, values);
    return { context: source, command, id: randomUUID() };
  };
  const fixtures = [];
  const writes = [];
  for (const action of model.OPERATION_ADMIN_ACTIONS) {
    const c = context(action);
    const raw = model.operationAdminSeed(c);
    if (action === 'save_project_execution_members') {
      raw.project_id = project;
      raw.user_id = member;
    }
    if (action === 'save_inventory_locations') {
      raw.name = 'Retained store';
      raw.kind = 'project_site';
      raw.site_project_id = project;
      raw.notes = 'Original site notes';
    }
    if (action === 'save_vendor_execution_profiles') {
      raw.vendor_id = vendor;
      raw.specialization = 'Retained execution';
      raw.service_areas = 'Local';
      raw.notes = 'Original vendor notes';
    }
    if (action === 'save_inspection_templates') {
      raw.name = 'Retained inspection';
      raw.kind = 'site';
      raw.checklist = [
        { key: 'site_ready', label: 'Ready 😀', required: true },
      ];
    }
    if (action === 'save_handover_templates') {
      raw.name = 'Retained handover';
      raw.checklist = [{ key: 'keys', label: 'Keys received', required: true }];
    }
    const p = prepare(action, raw);
    const receipt = json(rpc(p));
    assert.ok(
      model.operationAdminReceiptMatches(
        receipt,
        p.command,
        p.id,
        actor + ':' + org,
      ),
    );
    assert.equal(receipt.result.version, 1);
    assert.deepEqual(json(rpc(p, true)), receipt);
    assert.deepEqual(json(rpc(p)), receipt);
    fixtures.push({ ...p, receipt });
    writes.push({ ...p, receipt });
    const scopeProject =
      action === 'save_project_execution_members' ? project : null;
    const now = context(action, receipt.result.id, scopeProject),
      changed = model.operationAdminSeed(now);
    changed.active = false;
    if ('notes' in changed) changed.notes = '';
    if ('name' in changed) changed.name += ' revised';
    const edit = prepare(action, changed, receipt.result.id, scopeProject),
      after = json(rpc(edit));
    assert.ok(
      model.operationAdminReceiptMatches(
        after,
        edit.command,
        edit.id,
        actor + ':' + org,
      ),
    );
    assert.equal(after.result.version, 2);
    if ('notes' in changed) assert.equal(after.result.record.notes, '');
    assert.deepEqual(
      json(rpc(p)),
      receipt,
      'Later revisions must not replace the original receipt',
    );
    fixtures.push({ ...edit, receipt: after });
    writes.push({ ...edit, receipt: after });
    reject(
      rpc({
        ...p,
        command: {
          ...p.command,
          values: { ...p.command.values, active: !p.command.values.active },
        },
      }),
    );
    reject(rpc({ ...edit, id: randomUUID() }));
    passed(
      action +
        ' canonical create/edit, exact retry, original receipt after later revision, cleared optional text, stale target rollback',
    );
  }
  // Caller, tenant and independent selection permissions cannot be borrowed.
  const selected = writes.find(
    (p) => p.command.operation === 'save_handover_templates',
  );
  reject(rpc(selected, true), member);
  reject(rpc(selected, true, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'));
  const grant = (permission, enabled) =>
    run(
      enabled
        ? `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key=${literal(permission)} on conflict do nothing`
        : `delete from public.role_permissions where role_id=${literal(role)} and permission_id in(select id from public.permissions where key=${literal(permission)})`,
    );
  grant('handover.create', false);
  assert.deepEqual(json(rpc(selected, true)), selected.receipt);
  assert.deepEqual(json(rpc(selected)), selected.receipt);
  grant('handover.create', true);
  grant('handover.view', false);
  reject(rpc(selected, true));
  grant('handover.view', true);
  run(
    `update public.profiles set status='suspended' where id=${literal(actor)}`,
  );
  reject(rpc(selected, true));
  assert.throws(() => context('save_handover_templates'));
  run(`update public.profiles set status='active' where id=${literal(actor)}`);
  grant('vendor.view', false);
  const v = context('save_vendor_execution_profiles');
  assert.deepEqual(v.choices.vendors, []);
  const values = model.operationAdminSeed(v);
  values.vendor_id = vendor;
  reject(
    rpc({
      command: {
        operation: v.operation,
        projectId: null,
        target: v.target,
        values,
      },
      id: randomUUID(),
    }),
  );
  grant('vendor.view', true);
  grant('execution.view', false);
  assert.deepEqual(context('save_inventory_locations').choices.projects, []);
  grant('execution.view', true);
  passed(
    'current read authority, independent references, write-revoked receipts, actor/tenant and inactive-profile isolation',
  );
  // Raw source/value and false canonical acknowledgments are transactionally held.
  const newTemplate = () =>
    prepare('save_handover_templates', {
      name: 'A race ' + randomUUID(),
      active: true,
      checklist: [{ key: 'check', label: 'Original', required: false }],
    });
  let p = newTemplate();
  reject(
    rpc({
      ...p,
      command: { ...p.command, target: { ...p.command.target, version: 0.5 } },
    }),
  );
  reject(
    rpc({
      ...p,
      command: {
        ...p.command,
        values: {
          ...p.command.values,
          checklist: [{ key: '', label: 'unfinished', required: false }],
        },
      },
    }),
  );
  run(
    `create function private.test_admin_mutation() returns trigger language plpgsql as $$begin new.name='Substituted acknowledgment';return new;end$$;create trigger zz_test_admin_mutation before insert on public.handover_templates for each row execute function private.test_admin_mutation();`,
  );
  reject(rpc(newTemplate()));
  run(
    'drop trigger zz_test_admin_mutation on public.handover_templates;drop function private.test_admin_mutation();',
  );
  for (const sql of [
    `update private.operation_admin_receipts set receipt='{}' where actor_id=${literal(actor)}`,
    `delete from private.operation_admin_receipts where actor_id=${literal(actor)}`,
  ])
    reject('reset role;' + sql);
  passed(
    'malformed original and forged physical acknowledgment rollback; private immutable receipt retention',
  );
  // True competing sessions exercise organization-lock wakeup and epoch/source checks.
  for (const finish of ['commit', 'rollback']) {
    const p = newTemplate(),
      holder = session(
        `reset role;select 1 from public.organizations where id=${literal(org)} for update;update public.profiles set full_name=${literal('Concurrent actor ' + finish)} where id=${literal(actor)}`,
        'actor source holder',
        actor,
        true,
      );
    await holder.ready();
    const waiter = session(rpc(p), 'retained admin waiter', actor);
    await waiting(waiter, holder);
    holder.finish(finish);
    assert.equal((await holder.done).code, 0);
    const result = await waiter.done;
    if (finish === 'commit') assert.notEqual(result.code, 0, result.output);
    else {
      assert.equal(result.code, 0, result.error);
      assert.ok(
        model.operationAdminReceiptMatches(
          JSON.parse(result.output),
          p.command,
          p.id,
          actor + ':' + org,
        ),
      );
    }
    competingCases++;
  }
  // Duplicate original after another transaction's lost response still reads once.
  p = newTemplate();
  const holder = session(rpc(p), 'original write holder', actor, true);
  await holder.ready();
  const waiter = session(rpc(p), 'duplicate original waiter', actor);
  await waiting(waiter, holder);
  holder.finish('commit');
  const first = await holder.done,
    second = await waiter.done;
  assert.equal(first.code, 0, first.error);
  assert.equal(second.code, 0, second.error);
  assert.deepEqual(JSON.parse(second.output), json(rpc(p, true)));
  assert.equal(
    run(
      `select count(*)from private.operation_admin_receipts where submission_id=${literal(p.id)}`,
    ),
    '1',
  );
  // Source-first external update must make the command fail fast rather than deadlock.
  p = newTemplate();
  const epochHolder = session(
    `reset role;update public.profiles set full_name='Epoch held without organization lock' where id=${literal(member)}`,
    'external row holder',
    actor,
    true,
  );
  await epochHolder.ready();
  const noWait = session(rpc(p), 'epoch nowait command', actor);
  const fast = await noWait.done;
  assert.notEqual(fast.code, 0, fast.output);
  epochHolder.finish('rollback');
  assert.equal((await epochHolder.done).code, 0);
  assert.equal(json(rpc(p, true)), null);
  // Editable capacity fails closed, independent recovery still proves read scope.
  run(
    `insert into auth.users(id,email)select gen_random_uuid(),'admin-capacity-'||n||'@example.test' from generate_series(1,251)n;insert into public.organization_memberships(organization_id,user_id,status)select ${literal(org)},id,'active' from auth.users where email like 'admin-capacity-%';`,
  );
  assert.throws(() => context('save_project_execution_members'));
  const recovery = json(
    `select public.operation_admin_access_context(${literal(org)})`,
  );
  model.operationAdminAccessSchema.parse(recovery);
  assert.ok(recovery.actions.includes('save_project_execution_members'));
  assert.ok(recovery.projectIds.includes(project));
  passed(
    `${lockWaits} real row-lock waits and source-first NOWAIT, exact concurrent duplicate, complete capacity hold with independent recovery`,
  );
  const target = process.env.OPERATION_ADMIN_FIXTURE_FILE;
  if (target) writeFileSync(target, JSON.stringify(fixtures, null, 2) + '\n');
  console.log(
    `Administration contract passed: ${fixtures.length} exact shared receipts, five action families, ${competingCases + 2} competing session cases.`,
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  try {
    // DROP DATABASE can wait for a checkpoint on a busy hosted runner.
    // Keep the normal statement and competing-session timeouts unchanged.
    run('drop database if exists "' + database + '" with(force)', base, 300000);
    assert.equal(
      run(
        'select count(*) from pg_database where datname=' + literal(database),
        base,
      ),
      '0',
      'The temporary administration database still exists',
    );
  } finally {
    rmSync(schemaDirectory, { recursive: true, force: true });
  }
}
