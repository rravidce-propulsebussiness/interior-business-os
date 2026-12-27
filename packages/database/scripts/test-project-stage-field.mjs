import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or QC fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'stage_field_' + randomUUID().replaceAll('-', '');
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
function session(sql, name, actor = owner, hold = false) {
  // PostgreSQL truncates application_name at 63 bytes. Give every session a
  // bounded independent identity so descriptive labels cannot be truncated
  // into a collision or disappear from the exact waiter/holder assertion.
  const applicationName = 'field_' + randomUUID();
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
  const types = spawnSync(
    process.execPath,
    [
      'packages/database/scripts/generate-types.mjs',
      ...(process.argv.includes('--generate-types') ? [] : ['--check']),
    ],
    {
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, TEST_DATABASE_URL: connection },
    },
  );
  assert.equal(types.error, undefined);
  assert.equal(types.status, 0, types.stderr);
  passed('Field RPC generated types match the applied schema');
  if (verifyCanonical)
    passed(
      'full canonical database assertions pass with retained field storage and source guards',
    );
  run(
    setup +
      '\nreset role;\n' +
      readFileSync(
        file('tests/project-marketplace-request-fixture.sql'),
        'utf8',
      ) +
      '\n' +
      readFileSync(file('tests/project-stage-qc-fixture.sql'), 'utf8') +
      '\ncommit;\n',
  );
  const project = run(
    'select id from public.projects where organization_id=' +
      literal(org) +
      " and code='demo-3bhk'",
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  const fieldStage = run(
    'select id from private.construction_project_stages where project_id=' +
      literal(project) +
      " and instance_code='FOUNDATION'",
  );
  run(
    auth(
      'select public.construction_stage_execution_command(' +
        [org, project, fieldStage, 'reopen', ''].map(literal).join(',') +
        ');select public.project_work_item_command(' +
        [org, project, fieldStage].map(literal).join(',') +
        ",0,'reopen','{}');select public.project_work_item_command(" +
        [org, project, fieldStage].map(literal).join(',') +
        ",0,'start','{}')",
    ),
  );
  run(readFileSync(file('tests/project-stage-field-receipts.sql'), 'utf8'));

  const current = () =>
    JSON.parse(
      run(
        auth(
          'select public.project_stage_field_context(' +
            [org, project].map(literal).join(',') +
            ')',
        ),
      ),
    );
  const source = () => {
    const row = current().sources.find(
      (x) => x.stageId === fieldStage && x.kind === 'work' && x.index === 0,
    );
    assert.ok(row?.actions.includes('measure'));
    const { actions, blockers, currentValues, ...target } = row;
    void actions;
    void blockers;
    void currentValues;
    return {
      target,
      values: {
        action: 'measure',
        note: ' Exact concurrent note ',
        measurements: [{ label: ' Depth ', value: ' 1.250 ', unit: 'mm' }],
        userId: '',
        crew: '',
        reason: '',
        changeOrderId: '',
        title: '',
        photo: null,
      },
    };
  };
  const send = (input, key, lookup = false, upload = null) =>
    'select public.project_stage_field_' +
    (lookup ? 'receipt_read' : 'commit') +
    '(' +
    [
      literal(org),
      literal(project),
      literal(JSON.stringify(input.target)) + '::jsonb',
      literal(JSON.stringify(input.values)) + '::jsonb',
      literal(key),
      ...(lookup
        ? []
        : [upload ? literal(JSON.stringify(upload)) + '::jsonb' : 'null']),
    ].join(',') +
    ')';
  const receipt = (result) =>
    JSON.parse(result.output.split(/\r?\n/).find((x) => x.startsWith('{')));
  const success = (result) => assert.equal(result.code, 0, result.error);
  const failure = (result, code) => {
    assert.notEqual(result.code, 0);
    assert.match(result.error, new RegExp('\\b' + code + '\\b'));
  };
  const count = () =>
    JSON.parse(
      run(
        "select jsonb_build_object('events',(select count(*) from private.project_work_item_events),'receipts',(select count(*) from private.project_stage_field_receipts),'media',(select count(*) from private.site_media))",
      ),
    );
  const original = source();
  const key = randomUUID();
  const before = count();
  const holder = session(send(original, key), 'field original', owner, true);
  await holder.ready();
  const started = Date.now();
  assert.equal(run(auth(send(original, key, true))), '');
  assert.ok(Date.now() - started < 3000);
  assert.deepEqual(count(), before);
  passed(
    'in-flight field receipt lookup remains unknown read-only and nonblocking',
  );
  const waiter = session(send(original, key), 'equal field waiter');
  await waiting(waiter, holder);
  holder.finish('commit');
  const accepted = await holder.done;
  const duplicate = await waiter.done;
  success(accepted);
  success(duplicate);
  assert.deepEqual(receipt(accepted), receipt(duplicate));
  assert.equal(count().events, before.events + 1);
  assert.equal(count().receipts, before.receipts + 1);
  passed(
    'equal field submissions retain one canonical event and original receipt',
  );
  const changed = source();
  const changedKey = randomUUID();
  const first = session(
    send(changed, changedKey),
    'changed field holder',
    owner,
    true,
  );
  await first.ready();
  const different = session(
    send(
      { ...changed, values: { ...changed.values, note: 'different' } },
      changedKey,
    ),
    'changed field waiter',
  );
  await waiting(different, first);
  first.finish('commit');
  success(await first.done);
  failure(await different.done, '40001');
  passed(
    'same field submission cannot replace original raw text under concurrency',
  );
  const rolled = source();
  const rolledKey = randomUUID();
  const rolledBefore = count();
  const rollback = session(
    send(rolled, rolledKey),
    'rollback field holder',
    owner,
    true,
  );
  await rollback.ready();
  const retry = session(send(rolled, rolledKey), 'rollback field waiter');
  await waiting(retry, rollback);
  rollback.finish('rollback');
  success(await rollback.done);
  success(await retry.done);
  assert.equal(count().events, rolledBefore.events + 1);
  passed(
    'rolled back field delivery leaves no receipt or lost canonical event',
  );
  const fresh = source();
  const freshBefore = count();
  const one = session(
    send(fresh, randomUUID()),
    'distinct field holder',
    owner,
    true,
  );
  await one.ready();
  const two = session(send(fresh, randomUUID()), 'distinct field waiter');
  await waiting(two, one);
  one.finish('commit');
  success(await one.done);
  failure(await two.done, '40001');
  assert.equal(count().receipts, freshBefore.receipts + 1);
  passed(
    'distinct fresh field submissions serialize project-first without foreign-key deadlock',
  );
  async function mutationRace(sql, commit, label) {
    const input = source();
    const old = count();
    const mutation = session(
      'reset role;select 1 from public.projects where organization_id=' +
        literal(org) +
        ' and id=' +
        literal(project) +
        ' for update;' +
        sql(input),
      label + ' holder',
      owner,
      true,
    );
    await mutation.ready();
    const pending = session(send(input, randomUUID()), label + ' waiter');
    await waiting(pending, mutation);
    mutation.finish(commit ? 'commit' : 'rollback');
    success(await mutation.done);
    const result = await pending.done;
    if (commit) {
      failure(result, '40001');
      assert.equal(count().events, old.events);
    } else {
      success(result);
      assert.equal(count().events, old.events + 1);
    }
    passed(
      (commit ? 'committed ' : 'rolled-back ') +
        label +
        (commit
          ? ' rejects a waiting stale field command'
          : ' permits the exact waiting field command'),
    );
  }
  for (const commit of [true, false]) {
    await mutationRace(
      () =>
        'update private.project_stage_guidance set flow=flow||\'[{"kind":"material","index":0}]\'::jsonb where stage_id=' +
        literal(fieldStage) +
        ';update private.project_stage_guidance set flow=flow-(jsonb_array_length(flow)-1) where stage_id=' +
        literal(fieldStage),
      commit,
      'field guidance ABA',
    );
    await mutationRace(
      (input) =>
        "update private.site_media set filename='temporary-field-name.png' where id=" +
        literal(input.target.photo.mediaId) +
        ';update private.site_media set filename=' +
        literal(input.target.photo.filename) +
        ' where id=' +
        literal(input.target.photo.mediaId),
      commit,
      'field photograph identity ABA',
    );
    await mutationRace(
      (input) =>
        'update private.project_stage_activity_progress set assignee_id=' +
        literal(owner) +
        ' where stage_id=' +
        literal(fieldStage) +
        ' and activity_index=0;update private.project_stage_activity_progress set assignee_id=' +
        (input.target.assigneeId ? literal(input.target.assigneeId) : 'null') +
        ' where stage_id=' +
        literal(fieldStage) +
        ' and activity_index=0',
      commit,
      'field assignee ABA',
    );
  }
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^stage_field_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
