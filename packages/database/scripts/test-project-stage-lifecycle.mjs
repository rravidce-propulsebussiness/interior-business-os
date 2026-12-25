import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'stage_lifecycle_' + randomUUID().replaceAll('-', '');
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
const engineer = '22222222-2222-4222-8222-222222222222';
const begin = (actor = engineer) =>
  "begin isolation level read committed;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
  literal(actor) +
  ';set local role authenticated;';
const auth = (sql, actor = engineer) => begin(actor) + sql + ';commit;';
const fixture = readFileSync(file('tests/single-project-flow.sql'), 'utf8');
const boundary = (marker) => {
  const index = fixture.indexOf(marker);
  assert.ok(
    index >= 0 && fixture.indexOf(marker, index + marker.length) === -1,
    'unique canonical fixture boundary: ' + marker,
  );
  return index;
};
const setupEnd = boundary(
  '-- 5. Marking and excavation with engineer measurements.',
);
const helperStart = boundary('create function pg_temp.as_user(u uuid)');
const helperEnd = boundary(
  '-- 1. Confirm project and signed agreement; advance request issued once.',
);
assert.ok(helperStart < helperEnd && helperEnd < setupEnd);
const helpers = fixture.slice(helperStart, helperEnd);
const setup = fixture.slice(0, setupEnd);
assert.ok(!/\b(?:commit|rollback)\s*;/i.test(setup));
assert.ok(setup.includes("raise notice 'PASS 4:"));
const children = new Set();
async function until(check, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + label);
}
function session(sql, name, actor = engineer, hold = false) {
  // PostgreSQL truncates application_name at 63 bytes. Give every session a
  // bounded independent identity so descriptive labels cannot be truncated
  // into a collision or disappear from the exact waiter/holder assertion.
  const applicationName = 'stage_' + randomUUID();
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
    }, 'exact competing session waits on the authoritative project lock');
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
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical) {
    const types = spawnSync(
      process.execPath,
      ['packages/database/scripts/generate-types.mjs', '--check'],
      {
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, TEST_DATABASE_URL: connection },
      },
    );
    assert.equal(types.error, undefined);
    assert.equal(types.status, 0, types.stderr);
    passed('full canonical database assertions and generated RPC types match');
  }
  run(setup + '\ncommit;\n');
  const project = run(
    'select id from public.projects where organization_id=' +
      literal(org) +
      " and code='demo-3bhk'",
  );
  const template = run(
    'select id from public.inspection_templates where organization_id=' +
      literal(org) +
      " and name='Stage conformance'",
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  assert.match(template, /^[0-9a-f-]{36}$/);
  // Helpers and all regressions are transaction-local. Restore the genuine
  // pre-execution fixture by rolling back, not by clearing state or receipts.
  run(
    begin(owner) +
      'set local test.flow_project=' +
      literal(project) +
      ';set local test.flow_template=' +
      literal(template) +
      ';' +
      helpers +
      '\n' +
      readFileSync(file('tests/project-stage-lifecycle-receipts.sql'), 'utf8') +
      '\nrollback;\n',
  );
  const context = () =>
    JSON.parse(
      run(
        auth(
          'select public.construction_stage_execution_context(' +
            [org, project].map(literal).join(',') +
            ')',
        ),
      ),
    );
  const stage = run(
    'select id from private.construction_project_stages where organization_id=' +
      literal(org) +
      ' and project_id=' +
      literal(project) +
      " and instance_code='SITE_PREP'",
  );
  assert.match(stage, /^[0-9a-f-]{36}$/);
  const source = () => {
    const row = context().sources.find((row) => row.stage_id === stage);
    assert.ok(row);
    return row;
  };
  const command = (row, action, submission, lookup = false) =>
    'select public.construction_stage_execution_' +
    (lookup ? 'receipt_read' : 'commit') +
    '(' +
    [org, project, row.stage_id, row.title, row.context]
      .map(literal)
      .join(',') +
    ',' +
    row.version +
    ',' +
    [row.status, action, submission].map(literal).join(',') +
    ')';
  const projectWhere =
    'organization_id=' + literal(org) + ' and project_id=' + literal(project);
  const snapshot = () =>
    JSON.parse(
      run(
        'select jsonb_build_object(' +
          "'execution',coalesce((select to_jsonb(e) from private.construction_stage_execution e where " +
          projectWhere +
          ' and stage_id=' +
          literal(stage) +
          "),'null'::jsonb)," +
          "'receipts',(select count(*) from private.project_stage_lifecycle_receipts where " +
          projectWhere +
          '),' +
          "'changes',(select count(*) from private.project_stage_lifecycle_changes where " +
          projectWhere +
          '),' +
          "'events',(select count(*) from private.site_events where " +
          projectWhere +
          '))',
      ),
    );
  const one = source();
  const id = randomUUID();
  const initial = snapshot();
  const first = session(
    command(one, 'start', id),
    database + '_equal_first',
    engineer,
    true,
  );
  await first.ready();
  const equal = session(command(one, 'start', id), database + '_equal_waiter');
  await waiting(equal, first);
  assert.equal(
    run(
      auth(
        "set local statement_timeout='1s';set local lock_timeout='500ms';" +
          command(one, 'start', id, true),
      ),
    ),
    '',
  );
  assert.deepEqual(snapshot(), initial);
  passed(
    'in-flight lifecycle lookup is nonblocking unknown and creates nothing',
  );
  first.finish('commit');
  const [a, b] = await Promise.all([first.done, equal.done]);
  assert.equal(a.code, 0, a.error);
  assert.equal(b.code, 0, b.error);
  const receipt = JSON.parse(b.output);
  assert.equal(receipt.version, one.version + 1);
  assert.equal(receipt.submission_id, id);
  const afterStart = snapshot();
  assert.equal(afterStart.receipts, initial.receipts + 1);
  assert.equal(afterStart.events, initial.events + 1);
  assert.equal(source().version, one.version + 1);
  passed(
    'equal concurrent lifecycle submissions transition and audit exactly once',
  );

  const pausedSource = source();
  const pauseId = randomUUID();
  const discarded = session(
    command(pausedSource, 'pause', pauseId),
    database + '_rollback_first',
    engineer,
    true,
  );
  await discarded.ready();
  const survivor = session(
    command(pausedSource, 'pause', pauseId),
    database + '_rollback_waiter',
  );
  await waiting(survivor, discarded);
  discarded.finish('rollback');
  const [rolledBack, saved] = await Promise.all([
    discarded.done,
    survivor.done,
  ]);
  assert.equal(rolledBack.code, 0, rolledBack.error);
  assert.equal(saved.code, 0, saved.error);
  assert.equal(JSON.parse(saved.output).version, pausedSource.version + 1);
  assert.equal(source().status, 'on_hold');
  passed(
    'rolled-back lifecycle claim leaves no revision gap and its waiter saves once',
  );

  const resumeSource = source();
  const resumeId = randomUUID();
  const original = session(
    command(resumeSource, 'resume', resumeId),
    database + '_conflict_first',
    engineer,
    true,
  );
  await original.ready();
  const changed = session(
    command(
      { ...resumeSource, title: 'Changed retained title' },
      'resume',
      resumeId,
    ),
    database + '_conflict_waiter',
  );
  await waiting(changed, original);
  original.finish('commit');
  const [good, conflict] = await Promise.all([original.done, changed.done]);
  assert.equal(good.code, 0, good.error);
  assert.notEqual(conflict.code, 0);
  assert.match(conflict.error, /40001/);
  assert.equal(source().version, resumeSource.version + 1);
  passed(
    'concurrent changed lifecycle input cannot replace its original receipt',
  );

  const contract = () =>
    JSON.parse(
      run(
        "select jsonb_build_object('id',id,'version',version,'status',status) from public.contracts where organization_id=" +
          literal(org) +
          ' and project_id=' +
          literal(project) +
          " and status in ('active','on_hold')",
      ),
    );
  const transition = (row, status) =>
    'select public.contract_transition(' +
    [org, row.id].map(literal).join(',') +
    ',' +
    row.version +
    ',' +
    [status, 'Lifecycle lock regression'].map(literal).join(',') +
    ')';
  // Scope writer first: a rollback allows the original source; a commit must
  // make the waiter see the new revision/context and deny its old transition.
  const beforeScopeRollback = source();
  const scopeRollback = session(
    transition(contract(), 'on_hold'),
    database + '_scope_rollback',
    owner,
    true,
  );
  await scopeRollback.ready();
  const scopeSurvivor = session(
    command(beforeScopeRollback, 'pause', randomUUID()),
    database + '_scope_rollback_waiter',
  );
  await waiting(scopeSurvivor, scopeRollback);
  scopeRollback.finish('rollback');
  const [scopeDiscarded, scopeSaved] = await Promise.all([
    scopeRollback.done,
    scopeSurvivor.done,
  ]);
  assert.equal(scopeDiscarded.code, 0, scopeDiscarded.error);
  assert.equal(scopeSaved.code, 0, scopeSaved.error);
  assert.equal(source().version, beforeScopeRollback.version + 1);
  run(auth(command(source(), 'resume', randomUUID())));
  passed(
    'rolled-back agreement mutation preserves one explicit waiting lifecycle action',
  );

  const beforeScopeCommit = source();
  const beforeDenied = snapshot();
  const scopeCommit = session(
    transition(contract(), 'on_hold'),
    database + '_scope_commit',
    owner,
    true,
  );
  await scopeCommit.ready();
  const denied = session(
    command(beforeScopeCommit, 'pause', randomUUID()),
    database + '_scope_commit_waiter',
  );
  await waiting(denied, scopeCommit);
  scopeCommit.finish('commit');
  const [scopeAccepted, stale] = await Promise.all([
    scopeCommit.done,
    denied.done,
  ]);
  assert.equal(scopeAccepted.code, 0, scopeAccepted.error);
  assert.notEqual(stale.code, 0);
  assert.match(stale.error, /40001/);
  assert.deepEqual(snapshot().execution, beforeDenied.execution);
  assert.equal(snapshot().receipts, beforeDenied.receipts);
  assert.equal(source().version, beforeScopeCommit.version + 1);
  passed(
    'committed agreement mutation rejects a waiting stale lifecycle source',
  );
  run(auth(transition(contract(), 'active'), owner));

  // Lifecycle writer first: the competing scope writer must remain blocked
  // AFTER the receipt has been written and until lifecycle COMMIT, closing the
  // commit window a pre/post journal count alone cannot protect.
  const pinned = source();
  const pinnedId = randomUUID();
  const lifecycle = session(
    command(pinned, 'pause', pinnedId),
    database + '_receipt_before_scope',
    engineer,
    true,
  );
  await lifecycle.ready();
  const scopeWaiter = session(
    transition(contract(), 'on_hold'),
    database + '_scope_after_receipt',
    owner,
  );
  await waiting(scopeWaiter, lifecycle);
  assert.equal(contract().status, 'active');
  passed(
    'scope mutation waits beyond receipt creation until lifecycle transaction commits',
  );
  lifecycle.finish('commit');
  const [lifecycleSaved, scopeChanged] = await Promise.all([
    lifecycle.done,
    scopeWaiter.done,
  ]);
  assert.equal(lifecycleSaved.code, 0, lifecycleSaved.error);
  assert.equal(scopeChanged.code, 0, scopeChanged.error);
  assert.equal(source().version, pinned.version + 2);
  assert.equal(source().status, 'on_hold');
  assert.deepEqual(source().actions, []);
  const historical = JSON.parse(
    run(auth(command(pinned, 'pause', pinnedId, true))),
  );
  assert.equal(historical.version, pinned.version + 1);
  assert.equal(historical.context, pinned.context);
  assert.equal(historical.submission_id, pinnedId);
  passed(
    'later scope mutation preserves the exact accepted lifecycle receipt without replay',
  );
} finally {
  const active = [...children];
  for (const state of active) state.child.kill();
  await Promise.allSettled(active.map((state) => state.done));
  assert.match(database, /^stage_lifecycle_[a-f0-9]{32}$/);
  run('drop database if exists "' + database + '" with (force)', base);
}
