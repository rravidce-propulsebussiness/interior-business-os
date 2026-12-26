import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// The canonical scenario normally rolls back. Competing sessions need committed
// setup, so this runner always creates its own database and never commits a
// fixture into the caller's database. No production function is replaced.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'stage_race_' + randomUUID().replaceAll('-', '');
const target = new URL(base);
target.pathname = '/' + database;
const connection = assertLocalTestDatabase(target.toString());
const bin =
  process.env.PSQL_PATH ??
  (process.platform === 'win32'
    ? 'C:/Program Files/PostgreSQL/18/bin/psql.exe'
    : 'psql');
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
  return result.stdout.trim();
};
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const owner = '11111111-1111-4111-8111-111111111111';
const engineer = '22222222-2222-4222-8222-222222222222';
const begin = (actor) =>
  "begin isolation level read committed;set local statement_timeout='25s';set local request.jwt.claim.sub=" +
  literal(actor) +
  ';set local role authenticated;';
const auth = (sql, actor = owner) => begin(actor) + sql + ';commit;';
const passed = (label) => console.log('PASS: ' + label);

const fixture = readFileSync(file('tests/single-project-flow.sql'), 'utf8');
const boundary = (text) => {
  const index = fixture.indexOf(text);
  assert.ok(index >= 0, 'Canonical fixture boundary missing: ' + text);
  assert.equal(
    index,
    fixture.lastIndexOf(text),
    'Canonical fixture boundary must be unique: ' + text,
  );
  return index;
};
const certification = boundary("select pg_temp.certify('FOUNDATION',true);");
const helperStart = boundary('create function pg_temp.as_user(u uuid)');
const helperEnd = boundary(
  '-- 1. Confirm project and signed agreement; advance request issued once.',
);
assert.ok(helperStart < helperEnd && helperEnd < certification);
const helpers = fixture.slice(helperStart, helperEnd);
const setup = fixture.slice(0, certification);
assert.ok(setup.includes("select pg_temp.certify('SITE_PREP',false);"));
assert.ok(!/\b(?:commit|rollback)\s*;/i.test(setup));

const children = new Set();
async function until(check, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + label);
}
function session(sql, name, actor, hold = false) {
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
    'set application_name=' + literal(name) + ';' + begin(actor) + sql + ';',
  );
  if (hold) child.stdin.write('select ' + literal(marker) + ';\n');
  else child.stdin.end('commit;\n');
  return {
    name,
    done: state.done,
    async ready() {
      await until(() => {
        if (state.closed)
          throw new Error(
            state.error || 'Certification session closed before its hold',
          );
        return state.output.split(/\r?\n/).includes(marker);
      }, 'canonical certification completes before its transaction ends');
    },
    assertOpen() {
      assert.ok(!state.closed, state.error || 'Competing session closed');
    },
    finish: (command) => {
      assert.ok(['commit', 'rollback'].includes(command));
      child.stdin.end(command + ';\n');
    },
  };
}
async function waiting(waiter, holder) {
  await until(() => {
    waiter.assertOpen();
    holder.assertOpen();
    return (
      run(
        'select count(*) from pg_stat_activity waiter join pg_stat_activity holder on holder.pid=any(pg_blocking_pids(waiter.pid)) where waiter.datname=' +
          literal(database) +
          ' and holder.datname=' +
          literal(database) +
          ' and waiter.application_name=' +
          literal(waiter.name) +
          ' and holder.application_name=' +
          literal(holder.name) +
          " and waiter.wait_event_type='Lock'",
      ) === '1'
    );
  }, 'reopen waits on the exact uncommitted certification session');
}

run('create database "' + database + '"', base);
try {
  const initialized = spawnSync(
    process.execPath,
    ['packages/database/scripts/verify.mjs', '--initialize-only'],
    {
      encoding: 'utf8',
      timeout: 180000,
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
  // Runs real agreement, receipt, drawings, execution, work, checks, QC and
  // prerequisite certification. Stop before Foundation itself is certified.
  run(setup + '\ncommit;\n');
  const project = run(
    'select id from public.projects where organization_id=' +
      literal(org) +
      " and code='demo-3bhk'",
  );
  assert.match(project, /^[0-9a-f-]{36}$/i);
  const stage = run(
    'select id from private.construction_project_stages where organization_id=' +
      literal(org) +
      ' and project_id=' +
      literal(project) +
      " and instance_code='FOUNDATION'",
  );
  assert.match(stage, /^[0-9a-f-]{36}$/i);
  const template = run(
    'select id from public.inspection_templates where organization_id=' +
      literal(org) +
      " and name='Stage conformance'",
  );
  assert.match(template, /^[0-9a-f-]{36}$/i);
  const certifier =
    'set local test.flow_project=' +
    literal(project) +
    ';set local test.flow_template=' +
    literal(template) +
    ';' +
    helpers +
    "\nselect pg_temp.certify('FOUNDATION',true)";
  const command = (action) =>
    'select public.construction_stage_execution_command(' +
    [org, project, stage, action, 'Disposable certification concurrency check']
      .map(literal)
      .join(',') +
    ')';
  const projectWhere = (alias = '') =>
    alias +
    'organization_id=' +
    literal(org) +
    ' and ' +
    alias +
    'project_id=' +
    literal(project);
  const where = projectWhere() + ' and stage_id=' + literal(stage);
  const current =
    'private.construction_stage_current(' +
    [org, project, stage].map(literal).join(',') +
    ')';
  const snapshot = () =>
    JSON.parse(
      run(
        'set request.jwt.claim.sub=' +
          literal(owner) +
          ';select jsonb_build_object(' +
          "'execution',(select to_jsonb(e) from private.construction_stage_execution e where " +
          where +
          "),'current'," +
          current +
          ",'clearances',(select count(*) from private.construction_stage_clearances where " +
          where +
          "),'reviews',(select count(*) from private.construction_stage_reviews where " +
          where +
          "),'reopens',(select count(*) from private.site_events where " +
          projectWhere() +
          ' and record_id=' +
          literal(stage) +
          " and action='construction.stage.reopen'),'certifications',(select count(*) from private.site_events e join private.construction_stage_clearances c on c.id=e.record_id where " +
          projectWhere('e.') +
          ' and c.stage_id=' +
          literal(stage) +
          " and e.action='construction.quality.stage_clear'))",
      ),
    );

  const initial = snapshot();
  assert.equal(initial.execution.status, 'ready_for_qc');
  assert.equal(initial.current, false);
  assert.equal(initial.clearances, 0);
  assert.equal(initial.reviews, 0);

  // Rollback first, so the same genuine stage can then exercise the commit
  // order without deleting or fabricating a certificate between scenarios.
  const rolledBack = session(
    certifier,
    database + '_rollback_writer',
    owner,
    true,
  );
  await rolledBack.ready();
  const correction = session(
    command('reopen'),
    database + '_rollback_waiter',
    engineer,
  );
  await waiting(correction, rolledBack);
  assert.deepEqual(snapshot(), initial);
  passed('reopen waits for the exact uncommitted canonical certification');
  rolledBack.finish('rollback');
  const [discarded, corrected] = await Promise.all([
    rolledBack.done,
    correction.done,
  ]);
  assert.equal(discarded.code, 0, discarded.error);
  assert.equal(corrected.code, 0, corrected.error);
  const afterRollback = snapshot();
  assert.equal(afterRollback.current, false);
  assert.equal(afterRollback.clearances, initial.clearances);
  assert.equal(afterRollback.certifications, initial.certifications);
  assert.equal(afterRollback.reviews, initial.reviews);
  assert.equal(afterRollback.execution.status, 'in_progress');
  assert.equal(afterRollback.execution.updated_by, engineer);
  assert.equal(afterRollback.execution.field_finished_at, null);
  assert.equal(afterRollback.reopens, initial.reopens + 1);
  passed('rolled-back certification allows one explicit engineer correction');

  // All canonical work/check evidence is still complete, so the engineer can
  // explicitly submit for QC again before the successful certification race.
  run(auth(command('submit_for_qc'), engineer));
  const beforeCommit = snapshot();
  assert.equal(beforeCommit.execution.status, 'ready_for_qc');
  assert.equal(beforeCommit.current, false);
  const committed = session(
    certifier,
    database + '_commit_writer',
    owner,
    true,
  );
  await committed.ready();
  const stale = session(
    command('reopen'),
    database + '_commit_waiter',
    engineer,
  );
  await waiting(stale, committed);
  assert.deepEqual(snapshot(), beforeCommit);
  committed.finish('commit');
  const [certified, denied] = await Promise.all([committed.done, stale.done]);
  assert.equal(certified.code, 0, certified.error);
  assert.notEqual(denied.code, 0);
  assert.match(denied.error, /23514/);
  assert.match(
    denied.error,
    /Certified stage requires a formal corrective-action workflow/,
  );
  const afterCommit = snapshot();
  assert.equal(afterCommit.current, true);
  assert.equal(afterCommit.clearances, beforeCommit.clearances + 1);
  assert.equal(afterCommit.certifications, beforeCommit.certifications + 1);
  assert.equal(afterCommit.reviews, beforeCommit.reviews + 2);
  assert.equal(afterCommit.reopens, beforeCommit.reopens);
  assert.deepEqual(afterCommit.execution, beforeCommit.execution);
  passed('committed certification rejects the waiting stale reopen with 23514');
  passed('rejected reopen preserves certified execution and creates no audit');
} finally {
  const active = [...children];
  for (const state of active) state.child.kill();
  await Promise.allSettled(active.map((state) => state.done));
  assert.match(database, /^stage_race_[a-f0-9]{32}$/);
  run('drop database if exists "' + database + '" with (force)', base);
}
