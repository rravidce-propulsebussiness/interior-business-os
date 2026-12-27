import { readFileSync } from 'node:fs';
import { file } from './postgres.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'curing_material_receipts_' + randomUUID().replaceAll('-', '');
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
    throw new Error(
      String(result.error ?? '') +
        '\nstatus=' +
        result.status +
        '\n' +
        result.stderr,
    );
  return result.stdout.trim();
};
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const jsonLiteral = (value) => literal(JSON.stringify(value)) + '::jsonb';
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const owner = '11111111-1111-4111-8111-111111111111';
const auth = (sql, actor = owner) =>
  "begin isolation level read committed;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
  literal(actor) +
  ';set local role authenticated;' +
  sql +
  ';commit;';
const expectError = (sql, code, actor = owner, asAnon = false) => {
  const prefix = asAnon
    ? "begin;set local statement_timeout='30s';set local role anon;"
    : "begin;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
      literal(actor) +
      ';set local role authenticated;';
  const result = spawnSync(bin, args(connection), {
    input: prefix + sql + ';rollback;',
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
};
const children = new Set();
async function until(check, label) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + label);
}
function holdSession(sql) {
  const applicationName = 'cmr_' + randomUUID();
  const child = spawn(bin, args(connection), {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const state = { child, output: '', error: '', closed: false, done: null };
  children.add(state);
  child.stdout.on('data', (chunk) => (state.output += String(chunk)));
  child.stderr.on('data', (chunk) => (state.error += String(chunk)));
  state.done = new Promise((resolve) => {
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
      ";begin;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
      literal(owner) +
      ';set local role authenticated;' +
      sql +
      ';select ' +
      literal(marker) +
      ';\n',
  );
  return {
    name: applicationName,
    done: state.done,
    async ready() {
      await until(() => {
        if (state.closed) throw new Error(state.error || 'session closed');
        return state.output.split(/\r?\n/).includes(marker);
      }, 'held session ready');
    },
    finish(cmd) {
      child.stdin.end(cmd + ';\n');
    },
  };
}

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
      },
    },
  );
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
  assert.equal(types.status, 0, types.stderr);
  console.log('PASS: generated database types match the applied schema');

  const flowFixture = readFileSync(
    file('tests/single-project-flow.sql'),
    'utf8',
  );
  const setupEnd = flowFixture.indexOf(
    '-- 5. Marking and excavation with engineer measurements.',
  );
  assert.ok(setupEnd > 0, 'single-project-flow.sql boundary missing');
  run(flowFixture.slice(0, setupEnd) + '\nreset role;\ncommit;\n');

  const setup = JSON.parse(
    run(`
    begin;
    do $seed$
    declare
      v_project uuid;
      v_stage uuid;
      v_photo uuid := gen_random_uuid();
      v_today date := (now() at time zone private.project_zone(${literal(org)}))::date;
      v_now_local timestamp := now() at time zone private.project_zone(${literal(org)});
      v_round_time text := to_char(date_trunc('hour', v_now_local), 'HH24:MI');
      v_round_at timestamptz := date_trunc('hour', v_now_local) at time zone private.project_zone(${literal(org)});
    begin
      perform set_config('request.jwt.claim.sub', ${literal(owner)}, true);
      select id into strict v_project from public.projects where organization_id = ${literal(org)} and code = 'demo-3bhk';
      select id into strict v_stage from private.construction_project_stages where organization_id = ${literal(org)} and project_id = v_project and instance_code = 'FOUNDATION';
      insert into private.site_media(id, organization_id, project_id, filename, mime, bytes, category, caption, uploaded_by)
        values (v_photo, ${literal(org)}, v_project, 'curing-proof.jpg', 'image/jpeg', '\\xffd8ffe0'::bytea, 'curing', 'Curing proof', ${literal(owner)});
      perform set_config('test.cmr_setup', jsonb_build_object(
        'project', v_project,
        'stage', v_stage,
        'photo', v_photo,
        'today', v_today::text,
        'endDate', (v_today + 120)::text,
        'roundTime', v_round_time,
        'roundAt', v_round_at::text
      )::text, true);
    end
    $seed$;
    select current_setting('test.cmr_setup');
    commit;
  `),
  );

  // Feed dependencies and reset targets include both new tables.
  assert.equal(
    run(
      "select count(*) from private.mobile_project_feed_dependencies where relation in ('private.project_curing_receipts'::regclass,'private.project_work_item_material_receipts'::regclass)",
    ),
    '2',
  );
  assert.equal(
    run(
      "select array['private.project_curing_receipts'::regclass,'private.project_work_item_material_receipts'::regclass] <@ private.test_reset_targets()",
    ),
    't',
  );
  console.log('PASS: feed dependencies and reset targets registered');

  // Direct table access and anon access denied.
  const planSub = randomUUID();
  const planInput = {
    stage_id: setup.stage,
    title: 'Foundation slab curing',
    spec_reference: 'STR-04 clause 2.1',
    starts_on: setup.today,
    ends_on: setup.endDate,
    round_times: [setup.roundTime],
    grace_minutes: '60',
  };
  expectError('select * from private.project_curing_receipts', '42501');
  expectError(
    'select * from private.project_work_item_material_receipts',
    '42501',
  );
  expectError(
    `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'plan_create',${jsonLiteral(planInput)},${literal(planSub)})`,
    '42501',
    owner,
    true,
  );
  expectError(
    `select public.project_work_item_material_commit(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,'[]'::jsonb,${literal(randomUUID())})`,
    '42501',
    owner,
    true,
  );
  console.log('PASS: direct table and anonymous RPC access denied');

  // Curing plan_create: absent read -> commit -> exact retry -> read -> mismatch.
  assert.equal(
    run(
      auth(
        `select coalesce(public.project_curing_receipt_read(${literal(org)},${literal(setup.project)},'plan_create',${jsonLiteral(planInput)},${literal(planSub)})::text,'null')`,
      ),
    ),
    'null',
  );
  const planReceipt = JSON.parse(
    run(
      auth(
        `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'plan_create',${jsonLiteral(planInput)},${literal(planSub)})`,
      ),
    ),
  );
  assert.equal(planReceipt.action, 'plan_create');
  assert.ok(planReceipt.id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'plan_create',${jsonLiteral(planInput)},${literal(planSub)})`,
        ),
      ),
    ),
    planReceipt,
  );
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_curing_receipt_read(${literal(org)},${literal(setup.project)},'plan_create',${jsonLiteral(planInput)},${literal(planSub)})`,
        ),
      ),
    ),
    planReceipt,
  );
  assert.equal(
    run(
      `select count(*) from private.project_curing_plans where organization_id=${literal(org)} and project_id=${literal(setup.project)}`,
    ),
    '1',
  );
  expectError(
    `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'plan_create',${jsonLiteral({ ...planInput, title: 'Different title' })},${literal(planSub)})`,
    '40001',
  );
  console.log(
    'PASS: curing plan_create commit, exact retry, read and conflict check',
  );

  // Curing round_record: exact retry returns stored receipt instead of 23505.
  const roundSub = randomUUID();
  const roundInput = {
    plan_id: planReceipt.id,
    round_at: setup.roundAt,
    remarks: 'Slab ponded thoroughly',
  };
  const roundReceipt = JSON.parse(
    run(
      auth(
        `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'round_record',${jsonLiteral(roundInput)},${literal(roundSub)})`,
      ),
    ),
  );
  assert.equal(roundReceipt.action, 'round_record');
  assert.equal(typeof roundReceipt.late, 'boolean');
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'round_record',${jsonLiteral(roundInput)},${literal(roundSub)})`,
        ),
      ),
    ),
    roundReceipt,
  );
  assert.equal(
    run(
      `select count(*) from private.site_gate where curing_plan_id=${literal(planReceipt.id)}`,
    ),
    '1',
  );
  console.log(
    'PASS: curing round_record idempotent retry avoids 23505 duplicate error',
  );

  // Curing round_photo + plan_cancel with idempotent retry.
  const photoSub = randomUUID();
  const photoInput = { gate_id: roundReceipt.id, photo_id: setup.photo };
  const photoReceipt = JSON.parse(
    run(
      auth(
        `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'round_photo',${jsonLiteral(photoInput)},${literal(photoSub)})`,
      ),
    ),
  );
  assert.equal(photoReceipt.action, 'round_photo');
  assert.equal(photoReceipt.id, roundReceipt.id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'round_photo',${jsonLiteral(photoInput)},${literal(photoSub)})`,
        ),
      ),
    ),
    photoReceipt,
  );
  const cancelSub = randomUUID();
  const cancelInput = {
    plan_id: planReceipt.id,
    reason: 'Curing specification updated after slab inspection',
  };
  const cancelReceipt = JSON.parse(
    run(
      auth(
        `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'plan_cancel',${jsonLiteral(cancelInput)},${literal(cancelSub)})`,
      ),
    ),
  );
  assert.equal(cancelReceipt.action, 'plan_cancel');
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_curing_commit(${literal(org)},${literal(setup.project)},'plan_cancel',${jsonLiteral(cancelInput)},${literal(cancelSub)})`,
        ),
      ),
    ),
    cancelReceipt,
  );
  console.log('PASS: curing round_photo and plan_cancel exact retries');

  // Immutability check on sealed curing receipt.
  const tamper = spawnSync(bin, args(connection), {
    input: `begin;update private.project_curing_receipts set receipt='{}'::jsonb where submission_id=${literal(planSub)};rollback;`,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.notEqual(tamper.status, 0);
  assert.match(tamper.stderr, /ERROR:\s+23514:/);
  console.log('PASS: sealed curing receipt immutability enforced');

  // Material request: commit -> exact retry (no duplicate rows) -> read -> mismatch.
  const matSub = randomUUID();
  const items = [
    {
      item: 'Cement (OPC 53)',
      quantity: '15',
      unit: 'bags',
      required_date: setup.today,
    },
    {
      item: 'River sand',
      quantity: '4.5',
      unit: 'cum',
      required_date: setup.today,
    },
  ];
  assert.equal(
    run(
      auth(
        `select coalesce(public.project_work_item_material_receipt_read(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,${jsonLiteral(items)},${literal(matSub)})::text,'null')`,
      ),
    ),
    'null',
  );
  const matReceipt = JSON.parse(
    run(
      auth(
        `select public.project_work_item_material_commit(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,${jsonLiteral(items)},${literal(matSub)})`,
      ),
    ),
  );
  assert.equal(matReceipt.count, 2);
  assert.equal(matReceipt.stage_id, setup.stage);
  assert.equal(matReceipt.material_ids.length, 2);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_work_item_material_commit(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,${jsonLiteral(items)},${literal(matSub)})`,
        ),
      ),
    ),
    matReceipt,
  );
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_work_item_material_receipt_read(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,${jsonLiteral(items)},${literal(matSub)})`,
        ),
      ),
    ),
    matReceipt,
  );
  assert.equal(
    run(
      `select count(*) from private.site_material_needs where organization_id=${literal(org)} and project_id=${literal(setup.project)} and activity_index=0`,
    ),
    '2',
  );
  expectError(
    `select public.project_work_item_material_commit(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,${jsonLiteral([items[0]])},${literal(matSub)})`,
    '40001',
  );
  console.log(
    'PASS: material request commit, exact retry, read and conflict check',
  );

  // Concurrent duplicate material request sessions serialize cleanly to 1 insert set.
  const raceSub = randomUUID();
  const raceItems = [
    {
      item: 'Binding wire',
      quantity: '25',
      unit: 'kg',
      required_date: setup.today,
    },
  ];
  const raceSql = `select public.project_work_item_material_commit(${literal(org)},${literal(setup.project)},${literal(setup.stage)},0,${jsonLiteral(raceItems)},${literal(raceSub)})`;
  const holder = holdSession(raceSql);
  await holder.ready();
  const waiter = holdSession(raceSql);
  await until(
    () =>
      run(
        'select count(*) from pg_stat_activity w join pg_stat_activity h on h.pid=any(pg_blocking_pids(w.pid)) where w.datname=' +
          literal(database) +
          ' and w.application_name=' +
          literal(waiter.name) +
          ' and h.application_name=' +
          literal(holder.name) +
          " and w.wait_event_type='Lock'",
      ) === '1',
    'competing material request waits on receipt lock',
  );
  holder.finish('commit');
  const hRes = await holder.done;
  assert.equal(hRes.code, 0, hRes.error);
  waiter.finish('commit');
  const wRes = await waiter.done;
  assert.equal(wRes.code, 0, wRes.error);
  assert.deepEqual(
    JSON.parse(hRes.output.split(/\r?\n/)[0]),
    JSON.parse(wRes.output.split(/\r?\n/)[0]),
  );
  assert.equal(
    run(
      `select count(*) from private.site_material_needs where organization_id=${literal(org)} and project_id=${literal(setup.project)} and item='Binding wire'`,
    ),
    '1',
  );
  console.log(
    'PASS: competing concurrent material requests serialize to one physical row',
  );
  console.log(
    'Curing & material request receipt contract passed (1 competing session case, 1 observed lock wait).',
  );
} finally {
  for (const state of children) state.child.kill();
  run(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname=${literal(database)} and pid<>pg_backend_pid()`,
    base,
  );
  run('drop database if exists "' + database + '"', base);
}
