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
const database = 'stage_qc_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'qc_' + randomUUID();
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
  passed('QC RPC generated types match the applied schema');
  if (verifyCanonical)
    passed(
      'full canonical database assertions pass with retained QC storage and source guards',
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
  run(readFileSync(file('tests/project-stage-qc-receipts.sql'), 'utf8'));

  const current = () =>
    JSON.parse(
      run(
        auth(
          'select public.construction_stage_qc_context(' +
            [org, project].map(literal).join(',') +
            ')',
        ),
      ),
    );
  const stage = run(
    'select id from private.construction_project_stages where project_id=' +
      literal(project) +
      " and instance_code='FOUNDATION'",
  );
  const source = () => {
    const context = current();
    assert.equal(context.complete, true);
    assert.equal(context.can_submit, true);
    const row = context.sources.find(
      (value) => value.stageId === stage && value.index === 0,
    );
    assert.ok(row);
    assert.ok(row.decisions.includes('passed'));
    const { decisions, blockers, ...target } = row;
    void decisions;
    void blockers;
    const photoId = run(
      'select id from private.site_media where project_id=' +
        literal(project) +
        " and caption='Retained on-site QC evidence'",
    );
    const photo = context.photos.find((value) => value.mediaId === photoId);
    assert.ok(photo);
    return {
      target,
      values: {
        decision: 'passed',
        notes: '',
        onsite: true,
        photo: { kind: 'existing', ...photo },
      },
    };
  };
  const send = (input, key, lookup = false, upload = null) =>
    'select public.construction_stage_qc_' +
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
        : [
            upload === null
              ? 'null'
              : literal(JSON.stringify(upload)) + '::jsonb',
          ]),
    ].join(',') +
    ')';
  const snapshot = () =>
    JSON.parse(
      run(
        "select jsonb_build_object('findings',(select count(*) from private.construction_stage_qc_item_reviews)," +
          "'receipts',(select count(*) from private.project_stage_qc_receipts),'media',(select count(*) from private.site_media),'changes',(select count(*) from private.project_stage_lifecycle_changes))",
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
  const before = snapshot();
  const original = source();
  const key = randomUUID();
  const holder = session(
    send(original, key),
    'QC original holder',
    owner,
    true,
  );
  await holder.ready();
  const began = Date.now();
  assert.equal(run(auth(send(original, key, true))), '');
  assert.ok(Date.now() - began < 3000);
  assert.deepEqual(snapshot(), before);
  passed(
    'in-flight QC receipt lookup remains unknown nonblocking and read-only',
  );
  const duplicate = session(send(original, key), 'QC same submission waiter');
  await waiting(duplicate, holder);
  holder.finish('commit');
  const [saved, recovered] = await Promise.all([holder.done, duplicate.done]);
  success(saved);
  success(recovered);
  assert.deepEqual(outputReceipt(saved), outputReceipt(recovered));
  assert.equal(snapshot().findings, before.findings + 1);
  assert.equal(snapshot().receipts, before.receipts + 1);
  assert.equal(snapshot().media, before.media);
  passed(
    'equal concurrent QC submissions retain one finding photo and original receipt',
  );

  const retry = source();
  const retryKey = randomUUID();
  const retryBefore = snapshot();
  const rollback = session(
    send(retry, retryKey),
    'QC rolled-back holder',
    owner,
    true,
  );
  await rollback.ready();
  const retrying = session(send(retry, retryKey), 'QC rollback waiter');
  await waiting(retrying, rollback);
  rollback.finish('rollback');
  success(await rollback.done);
  success(await retrying.done);
  assert.equal(snapshot().findings, retryBefore.findings + 1);
  assert.equal(source().target.version, retry.target.version + 1);
  assert.equal(snapshot().receipts, retryBefore.receipts + 1);
  passed('rolled-back QC delivery leaves no receipt or source revision gap');

  const pinned = source();
  const pinnedKey = randomUUID();
  const pinnedHolder = session(
    send(pinned, pinnedKey),
    'QC immutable original holder',
    owner,
    true,
  );
  await pinnedHolder.ready();
  const changed = session(
    send(
      { ...pinned, values: { ...pinned.values, notes: 'Replacement finding' } },
      pinnedKey,
    ),
    'QC changed input waiter',
  );
  await waiting(changed, pinnedHolder);
  pinnedHolder.finish('commit');
  success(await pinnedHolder.done);
  failure(await changed.done, '40001');
  passed(
    'concurrent changed QC input cannot replace an immutable original finding',
  );

  const fieldMutation = (input) =>
    "reset role;update private.site_checks set status='recheck' where id=" +
    literal(input.target.fieldCheckId) +
    ";update private.site_checks set status='passed' where id=" +
    literal(input.target.fieldCheckId);
  const guidanceMutation =
    'reset role;update private.project_stage_guidance set flow=flow||\'[{"kind":"payment","index":0}]\'::jsonb where project_id=' +
    literal(project) +
    ' and stage_id=' +
    literal(stage);
  for (const [label, mutation] of [
    ['field-check ABA', fieldMutation],
    ['ordered QC guidance', () => guidanceMutation],
  ]) {
    for (const finish of ['commit', 'rollback']) {
      const input = source();
      const prior = snapshot();
      const writer = session(mutation(input), label + ' writer', owner, true);
      await writer.ready();
      const waiter = session(
        send(input, randomUUID()),
        label + ' stale QC waiter',
      );
      await waiting(waiter, writer);
      writer.finish(finish);
      success(await writer.done);
      const result = await waiter.done;
      if (finish === 'commit') {
        failure(result, '40001');
        assert.equal(snapshot().findings, prior.findings);
      } else {
        success(result);
        assert.equal(snapshot().findings, prior.findings + 1);
      }
      passed(
        finish === 'commit'
          ? 'committed ' + label + ' rejects a waiting stale QC finding'
          : 'rolled-back ' + label + ' permits the exact waiting QC finding',
      );
    }
  }
  const ownFirst = source();
  const ownKey = randomUUID();
  const owns = session(
    send(ownFirst, ownKey),
    'QC holds serialization through receipt commit',
    owner,
    true,
  );
  await owns.ready();
  const scopeAfter = session(
    guidanceMutation,
    'guidance mutation after QC receipt',
  );
  await waiting(scopeAfter, owns);
  owns.finish('commit');
  const owned = await owns.done;
  success(owned);
  success(await scopeAfter.done);
  assert.deepEqual(
    JSON.parse(run(auth(send(ownFirst, ownKey, true)))),
    outputReceipt(owned),
  );
  passed(
    'guidance writer waits beyond QC receipt creation until the original transaction commits',
  );

  const photoFirst = source();
  const photoKey = randomUUID();
  const photoOwner = session(
    send(photoFirst, photoKey),
    'QC keeps current photo identity stable',
    owner,
    true,
  );
  await photoOwner.ready();
  const rename = session(
    "reset role;update private.site_media set filename='Renamed inspection.png' where id=" +
      literal(photoFirst.values.photo.mediaId),
    'photo identity writer after QC',
  );
  await waiting(rename, photoOwner);
  photoOwner.finish('commit');
  success(await photoOwner.done);
  success(await rename.done);
  assert.equal(
    JSON.parse(run(auth(send(photoFirst, photoKey, true)))).values.photo
      .filename,
    photoFirst.values.photo.filename,
  );
  passed(
    'photo identity writer cannot cross the original QC evidence and receipt commit',
  );

  const newFile = source();
  const uploadKey = randomUUID();
  const descriptor = JSON.parse(
    run(
      "select jsonb_build_object('kind','upload','filename','race.png','mime','image/png','byteSize',8,'sha256',encode(extensions.digest(decode('89504e470d0a1a0a','hex'),'sha256'),'hex'))",
    ),
  );
  newFile.values.photo = descriptor;
  const preparation = JSON.parse(
    run(
      auth(
        'select public.construction_stage_qc_upload_prepare(' +
          [
            literal(org),
            literal(project),
            literal(JSON.stringify(newFile.target)) + '::jsonb',
            literal(JSON.stringify(newFile.values)) + '::jsonb',
            literal(uploadKey),
            "'postgres'",
          ].join(',') +
          ')',
      ),
    ),
  );
  const upload = {
    storage: 'postgres',
    uploadId: preparation.upload_id,
    base64: 'iVBORw0KGgo=',
  };
  const uploadBefore = snapshot();
  const uploader = session(
    send(newFile, uploadKey, false, upload),
    'QC new photo holder',
    owner,
    true,
  );
  await uploader.ready();
  const uploadRetry = session(
    send(newFile, uploadKey, false, upload),
    'QC equal new photo waiter',
  );
  await waiting(uploadRetry, uploader);
  uploader.finish('commit');
  const [uploaded, uploadRecovered] = await Promise.all([
    uploader.done,
    uploadRetry.done,
  ]);
  success(uploaded);
  success(uploadRecovered);
  assert.deepEqual(outputReceipt(uploaded), outputReceipt(uploadRecovered));
  assert.equal(snapshot().media, uploadBefore.media + 1);
  assert.equal(snapshot().findings, uploadBefore.findings + 1);
  passed(
    'equal concurrent upload commits register one photo and one canonical QC finding',
  );

  // Freeze the first fresh INSERT after its FK checks. The second distinct
  // submission must wait on the first project's UPDATE lock BEFORE its own
  // INSERT, rather than both holding compatible FK KEY SHARE locks and then
  // deadlocking when they upgrade. This detects the original commit-window bug.
  async function distinctFresh(
    label,
    table,
    firstSql,
    secondSql,
    firstKey,
    secondKey,
    rejectSecond = true,
  ) {
    const lock = 231800;
    run(
      'create function private.test_qc_fresh_receipt_barrier() returns trigger language plpgsql as $$begin if new.submission_id in (' +
        [firstKey, secondKey].map(literal).join(',') +
        ') then perform pg_advisory_xact_lock(' +
        lock +
        ');end if;return new;end$$;' +
        'create trigger zz_test_fresh_receipt_barrier after insert on private.' +
        table +
        ' for each row execute function private.test_qc_fresh_receipt_barrier()',
    );
    const controller = session(
      'select pg_advisory_xact_lock(' + lock + ')',
      label + ' FK barrier',
      owner,
      true,
    );
    await controller.ready();
    const first = session(firstSql, label + ' first fresh receipt');
    await waiting(first, controller);
    const second = session(secondSql, label + ' distinct fresh receipt');
    await waiting(second, first);
    controller.finish('commit');
    success(await controller.done);
    const firstResult = await first.done;
    const secondResult = await second.done;
    success(firstResult);
    if (rejectSecond) failure(secondResult, '40001');
    else success(secondResult);
    run(
      'drop trigger zz_test_fresh_receipt_barrier on private.' +
        table +
        ';drop function private.test_qc_fresh_receipt_barrier()',
    );
    passed(
      'distinct fresh ' +
        label +
        ' submissions serialize before receipt foreign-key locks',
    );
    return {
      first: outputReceipt(firstResult),
      second: rejectSecond ? null : outputReceipt(secondResult),
    };
  }
  const fresh = source();
  const freshKey = randomUUID();
  const freshOther = randomUUID();
  await distinctFresh(
    'QC',
    'project_stage_qc_receipts',
    send(fresh, freshKey),
    send(fresh, freshOther),
    freshKey,
    freshOther,
  );
  const lifecycle = JSON.parse(
    run(
      auth(
        'select public.construction_stage_execution_context(' +
          [org, project].map(literal).join(',') +
          ')',
      ),
    ),
  );
  const lifecycleSource = lifecycle.sources.find(
    (value) => value.stage_id === stage,
  );
  assert.ok(lifecycleSource?.actions.includes('reopen'));
  const lifecycleSend = (submission) =>
    'select public.construction_stage_execution_commit(' +
    [
      org,
      project,
      lifecycleSource.stage_id,
      lifecycleSource.title,
      lifecycleSource.context,
    ]
      .map(literal)
      .join(',') +
    ',' +
    lifecycleSource.version +
    ',' +
    [lifecycleSource.status, 'reopen', submission].map(literal).join(',') +
    ')';
  const stageKey = randomUUID();
  const stageOther = randomUUID();
  await distinctFresh(
    'stage lifecycle',
    'project_stage_lifecycle_receipts',
    lifecycleSend(stageKey),
    lifecycleSend(stageOther),
    stageKey,
    stageOther,
  );
  const marketplace = JSON.parse(
    run(
      auth(
        'select public.project_marketplace_request_context(' +
          [org, project].map(literal).join(',') +
          ')',
      ),
    ),
  );
  const material = marketplace.sources.find(
    (value) => value.item === 'Retained supplier request cement',
  );
  const offer = marketplace.offers.find(
    (value) => value.sku === 'RETAINED-CEMENT',
  );
  assert.ok(material);
  assert.ok(offer);
  const marketSend = (submission) =>
    'select public.project_marketplace_request_commit(' +
    [
      literal(org),
      literal(project),
      literal(JSON.stringify(material)) + '::jsonb',
      literal(JSON.stringify(offer)) + '::jsonb',
      literal(submission),
    ].join(',') +
    ')';
  const marketKey = randomUUID();
  const marketOther = randomUUID();
  await distinctFresh(
    'supplier request',
    'project_marketplace_request_receipts',
    marketSend(marketKey),
    marketSend(marketOther),
    marketKey,
    marketOther,
  );
  const gateKey = randomUUID();
  const gateOther = randomUUID();
  const gateDescription = 'Independent retained gate visits ' + randomUUID();
  const gateSend = (submission) =>
    'select public.project_site_gate_commit(' +
    [
      org,
      project,
      'visitor',
      gateDescription,
      'Original gate evidence',
      submission,
    ]
      .map(literal)
      .join(',') +
    ')';
  const gates = await distinctFresh(
    'gate entry',
    'project_site_gate_receipts',
    gateSend(gateKey),
    gateSend(gateOther),
    gateKey,
    gateOther,
    false,
  );
  assert.notEqual(gates.first.id, gates.second.id);
  assert.equal(
    run(
      'select count(*) from private.site_gate where project_id=' +
        literal(project) +
        ' and description=' +
        literal(gateDescription),
    ),
    '2',
  );
  assert.equal(
    run(
      'select count(*) from private.project_site_gate_receipts where submission_id in (' +
        [gateKey, gateOther].map(literal).join(',') +
        ')',
    ),
    '2',
  );
  passed(
    'distinct fresh gate submissions each retain their own canonical entry exactly once',
  );
  const schedule = JSON.parse(
    run(
      auth(
        'select public.project_stage_item_schedule_context(' +
          [org, project].map(literal).join(',') +
          ')',
      ),
    ),
  );
  assert.equal(schedule.can_submit, true);
  const planned = schedule.sources.find((value) => value.kind === 'work');
  assert.ok(planned);
  const today = run('select current_date::text');
  const scheduleSend = (submission) =>
    'select public.project_stage_item_schedule_commit(' +
    [
      literal(org),
      literal(project),
      literal(planned.stage_id),
      literal(planned.kind),
      planned.index,
      literal(planned.title),
      literal(today),
      literal(today),
      "'Exact original planned date'",
      planned.version,
      literal(submission),
    ].join(',') +
    ')';
  const scheduleKey = randomUUID();
  const scheduleOther = randomUUID();
  const plannedBefore = run(
    'select count(*) from private.project_stage_item_schedule_history where organization_id=' +
      literal(org) +
      ' and project_id=' +
      literal(project),
  );
  await distinctFresh(
    'item schedule',
    'project_stage_item_schedule_receipts',
    scheduleSend(scheduleKey),
    scheduleSend(scheduleOther),
    scheduleKey,
    scheduleOther,
  );
  assert.equal(
    Number(
      run(
        'select count(*) from private.project_stage_item_schedule_history where organization_id=' +
          literal(org) +
          ' and project_id=' +
          literal(project),
      ),
    ),
    Number(plannedBefore) + 1,
  );
  passed(
    'distinct same-source schedule submissions retain one exact versioned planning history',
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^stage_qc_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
