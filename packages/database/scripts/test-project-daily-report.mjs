import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';
import { exerciseUniversalProjectSiteReport } from './exercise-universal-project-site-report.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or report fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'daily_report_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'report_' + randomUUID();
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
        PROJECT_DAILY_REPORT_HARNESS_RUNNING: '1',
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
  passed('daily-report RPC generated types match the applied schema');
  if (verifyCanonical)
    passed(
      'full canonical database assertions pass with retained daily-report source and receipt guards',
    );
  run(setup + '\nreset role;\ncommit;\n');
  const project = run(
    'select id from public.projects where organization_id=' +
      literal(org) +
      " and code='demo-3bhk'",
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  run(readFileSync(file('tests/project-daily-report-receipts.sql'), 'utf8'));
  const engineer = '22222222-2222-4222-8222-222222222222';
  const current = () =>
    JSON.parse(
      run(
        auth(
          'select public.project_site_report_context(' +
            [org, project].map(literal).join(',') +
            ')',
          engineer,
        ),
      ),
    );
  const source = () => {
    const context = current();
    assert.equal(context.complete, true);
    assert.equal(context.can_submit, true);
    assert.ok(context.target);
    return {
      target: context.target,
      values: {
        report_date: context.policy.today,
        worker_count: '  +0005\t',
        completed_work: '  Installed and inspected ground floor beams  ',
        tomorrow_plan: '  Check alignment and begin curing  ',
        tomorrow_workers: '',
        blockers: 'Waiting for alignment check',
        checks_done: 'Measured beam dimensions',
        checks_required: 'Engineer review',
      },
    };
  };
  const send = (input, key, lookup = false) =>
    'select public.project_site_report_' +
    (lookup ? 'receipt_read' : 'commit') +
    '(' +
    [
      literal(org),
      literal(project),
      literal(JSON.stringify(input.target)) + '::jsonb',
      literal(JSON.stringify(input.values)) + '::jsonb',
      literal(key),
    ].join(',') +
    ')';
  const snapshot = () =>
    JSON.parse(
      run(
        "select jsonb_build_object('reports',(select count(*) from private.site_reports),'receipts',(select count(*) from private.project_daily_report_receipts),'events',(select count(*) from private.site_events where action='daily.reported'),'source',(select context from private.project_daily_report_sources where project_id=" +
          literal(project) +
          '))',
      ),
    );
  const outputReceipt = (result) =>
    JSON.parse(
      result.output.split(/\r?\n/).find((line) => line.startsWith('{')),
    );
  const success = (result) => assert.equal(result.code, 0, result.error);
  const failure = (result, code) => {
    assert.notEqual(result.code, 0);
    assert.match(result.error, new RegExp('\\b' + code + '\\b'));
  };
  const equal = source();
  const key = randomUUID();
  const before = snapshot();
  const holder = session(
    send(equal, key),
    'original report holder',
    engineer,
    true,
  );
  await holder.ready();
  const began = Date.now();
  assert.equal(run(auth(send(equal, key, true), engineer)), '');
  assert.ok(Date.now() - began < 3000);
  assert.deepEqual(snapshot(), before);
  passed(
    'in-flight report receipt lookup is nonblocking unknown and creates nothing',
  );
  const duplicate = session(
    send(equal, key),
    'same report submission waiter',
    engineer,
  );
  await waiting(duplicate, holder);
  holder.finish('commit');
  const [saved, recovered] = await Promise.all([holder.done, duplicate.done]);
  success(saved);
  success(recovered);
  assert.deepEqual(outputReceipt(saved), outputReceipt(recovered));
  assert.deepEqual(snapshot(), {
    ...before,
    reports: before.reports + 1,
    receipts: before.receipts + 1,
    events: before.events + 1,
  });
  passed(
    'equal concurrent submissions retain one original report receipt and event',
  );

  const retry = source();
  const retryKey = randomUUID();
  const retryBefore = snapshot();
  const rollback = session(
    send(retry, retryKey),
    'rolled-back report holder',
    engineer,
    true,
  );
  await rollback.ready();
  const retrying = session(
    send(retry, retryKey),
    'report rollback waiter',
    engineer,
  );
  await waiting(retrying, rollback);
  rollback.finish('rollback');
  success(await rollback.done);
  success(await retrying.done);
  assert.deepEqual(snapshot(), {
    ...retryBefore,
    reports: retryBefore.reports + 1,
    receipts: retryBefore.receipts + 1,
    events: retryBefore.events + 1,
  });
  passed(
    'rolled-back report delivery permits one waiting original without a source generation gap',
  );

  const pinned = source();
  const pinnedKey = randomUUID();
  const pinnedBefore = snapshot();
  const pinnedHolder = session(
    send(pinned, pinnedKey),
    'immutable report holder',
    engineer,
    true,
  );
  await pinnedHolder.ready();
  const changed = session(
    send(
      { ...pinned, values: { ...pinned.values, worker_count: '5' } },
      pinnedKey,
    ),
    'changed raw report waiter',
    engineer,
  );
  await waiting(changed, pinnedHolder);
  pinnedHolder.finish('commit');
  success(await pinnedHolder.done);
  failure(await changed.done, '40001');
  assert.deepEqual(snapshot(), {
    ...pinnedBefore,
    reports: pinnedBefore.reports + 1,
    receipts: pinnedBefore.receipts + 1,
    events: pinnedBefore.events + 1,
  });
  passed(
    'concurrent changed raw report spelling cannot replace the accepted original',
  );

  // Stop each fresh receipt INSERT after its FK checks. The second independent
  // submission must wait on the first project's lock before entering its own
  // INSERT, rather than accumulating a second KEY SHARE lock and deadlocking.
  const fresh = source(),
    firstKey = randomUUID(),
    secondKey = randomUUID();
  const freshBefore = snapshot();
  run(
    'create function private.test_report_fresh_barrier() returns trigger language plpgsql as $$begin if new.submission_id in (' +
      [firstKey, secondKey].map(literal).join(',') +
      ') then perform pg_advisory_xact_lock(231900);end if;return new;end$$;create trigger zz_test_report_fresh_barrier after insert on private.project_daily_report_receipts for each row execute function private.test_report_fresh_barrier()',
  );
  const controller = session(
    'select pg_advisory_xact_lock(231900)',
    'report FK barrier',
    owner,
    true,
  );
  await controller.ready();
  const first = session(
    send(fresh, firstKey),
    'first independent report',
    engineer,
  );
  await waiting(first, controller);
  const second = session(
    send(fresh, secondKey),
    'second independent report',
    engineer,
  );
  await waiting(second, first);
  controller.finish('commit');
  success(await controller.done);
  const firstResult = await first.done,
    secondResult = await second.done;
  success(firstResult);
  success(secondResult);
  assert.notEqual(
    outputReceipt(firstResult).report_id,
    outputReceipt(secondResult).report_id,
  );
  assert.deepEqual(snapshot(), {
    ...freshBefore,
    reports: freshBefore.reports + 2,
    receipts: freshBefore.receipts + 2,
    events: freshBefore.events + 2,
  });
  run(
    'drop trigger zz_test_report_fresh_barrier on private.project_daily_report_receipts;drop function private.test_report_fresh_barrier()',
  );
  passed(
    'distinct same-source reports serialize before receipt foreign keys and both succeed',
  );

  const phaseAba =
    "reset role;update private.site_state set stage='client_approved' where project_id=" +
    literal(project) +
    ";update private.site_state set stage='execution' where project_id=" +
    literal(project);
  for (const outcome of ['rollback', 'commit']) {
    const original = source(),
      originalKey = randomUUID(),
      old = snapshot();
    const writer = session(phaseAba, 'phase ABA ' + outcome, owner, true);
    await writer.ready();
    const waiter = session(
      send(original, originalKey),
      'report waits for phase ABA',
      engineer,
    );
    await waiting(waiter, writer);
    writer.finish(outcome);
    success(await writer.done);
    const result = await waiter.done;
    if (outcome === 'commit') {
      failure(result, '40001');
      assert.equal(snapshot().reports, old.reports);
      assert.notEqual(snapshot().source, old.source);
      passed('committed phase ABA rejects the waiting original report source');
    } else {
      success(result);
      assert.deepEqual(snapshot(), {
        ...old,
        reports: old.reports + 1,
        receipts: old.receipts + 1,
        events: old.events + 1,
      });
      passed(
        'rolled-back phase ABA preserves the waiting original report source',
      );
    }
  }
  const beforePhase = source(),
    phaseKey = randomUUID();
  const reporting = session(
    send(beforePhase, phaseKey),
    'report holds project through receipt',
    engineer,
    true,
  );
  await reporting.ready();
  const phaseWriter = session(phaseAba, 'phase writer after report receipt');
  await waiting(phaseWriter, reporting);
  reporting.finish('commit');
  const reported = await reporting.done;
  success(reported);
  success(await phaseWriter.done);
  assert.deepEqual(
    JSON.parse(run(auth(send(beforePhase, phaseKey, true), engineer))),
    outputReceipt(reported),
  );
  passed(
    'phase writer waits beyond report receipt creation until original commit',
  );

  const assign = (role) =>
    'select public.project_site_command(' +
    [
      literal(org),
      literal(project),
      "'assign'",
      literal(JSON.stringify({ user_id: engineer, role })) + '::jsonb',
    ].join(',') +
    ')';
  for (const outcome of ['rollback', 'commit']) {
    const original = source(),
      old = snapshot();
    const writer = session(
      assign('watchman'),
      'site role revocation ' + outcome,
      owner,
      true,
    );
    await writer.ready();
    const waiter = session(
      send(original, randomUUID()),
      'report waits for current site role',
      engineer,
    );
    await waiting(waiter, writer);
    writer.finish(outcome);
    success(await writer.done);
    const result = await waiter.done;
    if (outcome === 'commit') {
      failure(result, '42501');
      assert.equal(snapshot().reports, old.reports);
      assert.deepEqual(
        JSON.parse(run(auth(send(equal, key, true), engineer))),
        outputReceipt(saved),
      );
      run(auth(assign('site_engineer')));
      passed(
        'committed write-role revocation rejects fresh reports while original receipts remain readable',
      );
    } else {
      success(result);
      assert.equal(snapshot().reports, old.reports + 1);
      passed(
        'rolled-back write-role revocation preserves current report permission',
      );
    }
  }
  const multi = source(),
    engineerKey = randomUUID(),
    ownerKey = randomUUID(),
    multiBefore = snapshot();
  const engineerReport = session(
    send(multi, engineerKey),
    'engineer independent daily report',
    engineer,
    true,
  );
  await engineerReport.ready();
  const managerReport = session(
    send(multi, ownerKey),
    'manager independent daily report',
    owner,
  );
  await waiting(managerReport, engineerReport);
  engineerReport.finish('commit');
  const [engineerResult, managerResult] = await Promise.all([
    engineerReport.done,
    managerReport.done,
  ]);
  success(engineerResult);
  success(managerResult);
  assert.notEqual(
    outputReceipt(engineerResult).report_id,
    outputReceipt(managerResult).report_id,
  );
  assert.equal(run(auth(send(multi, engineerKey, true), owner)), '');
  assert.deepEqual(snapshot(), {
    ...multiBefore,
    reports: multiBefore.reports + 2,
    receipts: multiBefore.receipts + 2,
    events: multiBefore.events + 2,
  });
  passed(
    'independent actors may report the same day without sharing original receipt authority',
  );

  const legacy = source(),
    legacyKey = randomUUID(),
    legacyBefore = snapshot();
  const legacyWriter = session(
    'select public.project_site_command(' +
      [
        literal(org),
        literal(project),
        "'report_add'",
        literal(JSON.stringify(legacy.values)) + '::jsonb',
      ].join(',') +
      ')',
    'canonical website report holder',
    engineer,
    true,
  );
  await legacyWriter.ready();
  const retained = session(
    send(legacy, legacyKey),
    'retained report after canonical website',
    engineer,
  );
  await waiting(retained, legacyWriter);
  legacyWriter.finish('commit');
  success(await legacyWriter.done);
  success(await retained.done);
  assert.deepEqual(snapshot(), {
    ...legacyBefore,
    reports: legacyBefore.reports + 2,
    receipts: legacyBefore.receipts + 1,
    events: legacyBefore.events + 2,
  });
  passed(
    'canonical website and retained daily reports remain independent without source invalidation',
  );
  await exerciseUniversalProjectSiteReport({
    run,
    auth,
    session,
    waiting,
    org,
    project,
    owner,
    engineer,
    source,
    snapshot,
    success,
    failure,
    outputReceipt,
    passed,
  });
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^daily_report_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
