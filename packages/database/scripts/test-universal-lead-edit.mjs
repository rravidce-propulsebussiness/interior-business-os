import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

// Every assertion runs on the canonical migrated schema in a newly created,
// disposable loopback database. No hosted project or real tenant is contacted.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'universal_lead_edit_' + randomUUID().replaceAll('-', '');
const target = new URL(base);
target.pathname = '/' + database;
const connection = assertLocalTestDatabase(target.toString());
const bin = process.env.PSQL_PATH ?? 'psql';
const args = (url = connection) => [
  '-X',
  '-qAt',
  '-v',
  'ON_ERROR_STOP=1',
  '-v',
  'VERBOSITY=verbose',
  '-d',
  url,
];
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
function execute(sql, url = connection) {
  return spawnSync(bin, args(url), {
    input: sql,
    encoding: 'utf8',
    timeout: 40000,
    maxBuffer: 16 * 1024 * 1024,
  });
}
function run(sql, url = connection) {
  const result = execute(sql, url);
  if (result.error || result.status !== 0)
    throw new Error(String(result.error ?? '') + '\n' + result.stderr);
  return result.stdout.trim();
}
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const otherOrg = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const owner = '11111111-1111-4111-8111-111111111111';
const editor = 'a1000000-0000-4000-8000-000000000001';
const branchEditor = 'a1000000-0000-4000-8000-000000000002';
const branch = 'a1000000-0000-4000-8000-000000000003';
const role = 'a1000000-0000-4000-8000-000000000004';
const branchRole = 'a1000000-0000-4000-8000-000000000005';
const membership = 'a1000000-0000-4000-8000-000000000006';
const branchMembership = 'a1000000-0000-4000-8000-000000000007';
const auth = (sql, actor = owner, options = {}) =>
  `begin isolation level read committed${options.readOnly ? ' read only' : ''};set local statement_timeout='20s';` +
  (options.before ?? '') +
  `set local request.jwt.claim.sub=${literal(actor)};set local role ${options.anon ? 'anon' : 'authenticated'};${sql};commit;`;
const call = (mode, submission, body, organization = org) =>
  `select coalesce(public.universal_lead_edit_${mode === 'commit' ? 'commit' : 'receipt_read'}(${literal(organization)},${literal(submission)},${literal(body)})::text,'null')`;
const expectError = (sql, code, actor = owner, options = {}) => {
  const result = execute(auth(sql, actor, options));
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
};
function start(sql, applicationName, open = false) {
  assert.ok(
    applicationName.length <= 63,
    'PostgreSQL application_name must not truncate the race barrier identity',
  );
  const child = spawn(bin, args(), {
    env: { ...process.env, PGAPPNAME: applicationName },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (part) => {
    stdout += part;
  });
  child.stderr.on('data', (part) => {
    stderr += part;
  });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    // Process exit may precede the last psql diagnostic on stderr.
    // Wait for both output streams before checking the exact SQLSTATE.
    child.once('close', (code) =>
      resolve({ code, stdout: stdout.trim(), stderr }),
    );
  });
  if (open) child.stdin.write(sql);
  else child.stdin.end(sql);
  return { child, done, output: () => stdout };
}
async function waitFor(check, label) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (check()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for ' + label);
}
const waiting = (name) =>
  run(
    `select count(*) from pg_stat_activity where application_name=${literal(name)} and wait_event_type='Lock'`,
  ) === '1';
const processes = new Set();
function tracked(sql, name, open = false) {
  const result = start(sql, name, open);
  processes.add(result.child);
  result.child.once('exit', () => processes.delete(result.child));
  return result;
}

run('create database "' + database + '"', base);
try {
  const initialize = spawnSync(
    process.execPath,
    ['packages/database/scripts/verify.mjs', '--initialize-only'],
    {
      encoding: 'utf8',
      timeout: 300000,
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialize.status, 0, initialize.stderr);
  console.log(
    'PASS: fresh canonical migrations and repeatable seeds; no hosted database',
  );

  const leadId = run(
    `select id from public.leads where organization_id=${literal(org)} and lifecycle<>'archived' order by id limit 1`,
  );
  assert.match(leadId, /^[0-9a-f-]{36}$/);
  const otherLead = randomUUID();
  run(`insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id)
    select ${literal(otherLead)},organization_id,'UNIVERSAL-EDIT-OTHER','Other local fixture','+91 90000 00001',source_id,stage_id
      from public.leads where id=${literal(leadId)}`);
  const row = () =>
    JSON.parse(
      run(`select to_jsonb(l) from public.leads l where id=${literal(leadId)}`),
    );
  const fields = {
    name: '  Retained original lead  ',
    phone: '+91 90000 00000',
    location: '  Chennai  ',
    notes: 'First line\n保留🙂\n  Last line  ',
  };
  const original = (changes = {}, id = leadId) =>
    JSON.stringify(
      {
        leadId: id,
        baseVersion:
          id === leadId
            ? row().version
            : Number(
                run(`select version from public.leads where id=${literal(id)}`),
              ),
        fields: { ...fields, ...changes },
      },
      null,
      2,
    );
  const receipts = () =>
    Number(
      run(
        `select count(*) from private.universal_lead_edit_receipts where organization_id=${literal(org)}`,
      ),
    );
  const events = () =>
    Number(
      run(
        `select count(*) from public.lead_activities where organization_id=${literal(org)} and lead_id=${literal(leadId)} and activity_type='system' and body='Lead details updated'`,
      ),
    );
  const read = (submission, body, actor = owner) =>
    JSON.parse(
      run(auth(call('receipt', submission, body), actor, { readOnly: true })),
    );
  const commit = (submission, body, actor = owner) =>
    JSON.parse(run(auth(call('commit', submission, body), actor)));

  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_edit_receipt_read(uuid,uuid,text)'::regprocedure",
    ),
    's:true',
  );
  assert.equal(
    run(
      "select relrowsecurity and relforcerowsecurity from pg_class where oid='private.universal_lead_edit_receipts'::regclass",
    ),
    't',
  );
  assert.equal(
    run(
      "select relrowsecurity and relforcerowsecurity from pg_class where oid='private.universal_staging_lead_edit_scopes'::regclass",
    ),
    't',
  );
  assert.equal(
    run(
      "select array['private.universal_lead_edit_receipts'::regclass,'private.universal_staging_lead_edit_scopes'::regclass] <@ private.test_reset_targets()",
    ),
    't',
  );
  expectError(call('commit', randomUUID(), original()), '42501');
  expectError(call('receipt', randomUUID(), original()), '42501');
  expectError(call('commit', randomUUID(), original()), '42501', owner, {
    anon: true,
  });
  for (const table of [
    'universal_lead_edit_receipts',
    'universal_staging_lead_edit_scopes',
  ])
    expectError('select * from private.' + table, '42501');
  expectError(
    `insert into private.universal_staging_lead_edit_scopes values(${literal(org)},true,now()+interval '1 day')`,
    '42501',
  );
  run(
    `insert into private.universal_staging_read_scopes(organization_id,enabled,reviewed_until,lease_seconds) values(${literal(org)},true,now()+interval '1 day',900)`,
  );
  expectError(call('commit', randomUUID(), original()), '42501');
  run(
    `insert into private.universal_staging_lead_edit_scopes values(${literal(org)},true,now()+interval '1 day')`,
  );
  expectError(call('commit', randomUUID(), original(), otherOrg), '42501');
  expectError(call('commit', randomUUID(), original()), '42501', '');
  console.log(
    'PASS: empty write enrollment, private FORCE RLS, anon/tenant isolation and read enrollment independence',
  );

  const submission = randomUUID();
  const body = original();
  const before = row();
  const beforeEvents = events();
  assert.equal(read(submission, body), null);
  assert.equal(receipts(), 0);
  const accepted = commit(submission, body);
  assert.deepEqual(accepted, {
    version: 1,
    outcome: 'confirmed',
    original: {
      scope: { userId: owner, organizationId: org },
      id: submission,
      operation: 'lead_edit',
      body,
    },
    receipt: {
      operation: 'lead_edit',
      submissionId: submission,
      leadId,
      baseVersion: before.version,
      committedVersion: before.version + 1,
    },
  });
  const saved = row();
  for (const [key, value] of Object.entries(fields))
    assert.equal(saved[key], value);
  assert.equal(saved.version, before.version + 1);
  assert.equal(events(), beforeEvents + 1);
  assert.equal(receipts(), 1);
  assert.deepEqual(commit(submission, body), accepted);
  assert.deepEqual(read(submission, body), accepted);
  assert.equal(row().version, saved.version);
  assert.equal(events(), beforeEvents + 1);
  console.log(
    'PASS: exact SQL-owned retained original, one canonical crm_save edit/event and idempotent receipt',
  );

  const parsed = JSON.parse(body);
  const changedBodies = [
    JSON.stringify(parsed),
    JSON.stringify({
      fields: parsed.fields,
      baseVersion: parsed.baseVersion,
      leadId,
    }),
    JSON.stringify({ ...parsed, leadId: otherLead }),
    JSON.stringify({ ...parsed, baseVersion: parsed.baseVersion + 1 }),
    ...Object.keys(fields).map((key) =>
      JSON.stringify({
        ...parsed,
        fields: { ...parsed.fields, [key]: parsed.fields[key] + ' ' },
      }),
    ),
    body.replace('保留', '\\u4fdd\\u7559'),
  ];
  for (const changed of changedBodies) {
    expectError(call('commit', submission, changed), '40001');
    expectError(call('receipt', submission, changed), '40001');
  }
  expectError(
    `update private.universal_lead_edit_receipts set original_body=original_body||' ' where submission_id=${literal(submission)}`,
    '42501',
  );
  const immutable = execute(
    `update private.universal_lead_edit_receipts set original_body=original_body||' ' where submission_id=${literal(submission)}`,
  );
  assert.notEqual(immutable.status, 0);
  assert.match(immutable.stderr, /23514/);
  const individualDelete = execute(
    `delete from private.universal_lead_edit_receipts where submission_id=${literal(submission)}`,
  );
  assert.notEqual(individualDelete.status, 0);
  assert.match(individualDelete.stderr, /23514/);
  assert.equal(row().version, saved.version);
  const freshNoOp = original();
  const noOpVersion = row().version;
  commit(randomUUID(), freshNoOp);
  assert.equal(
    row().version,
    noOpVersion + 1,
    'state equality cannot acknowledge an unrecorded original',
  );
  console.log(
    'PASS: exact raw field strings, JSON order/whitespace/escape spelling, immutable receipts and no state-equality shortcut',
  );

  for (const invalid of [
    'null',
    '[]',
    '{',
    JSON.stringify({ ...parsed, extra: true }),
    JSON.stringify({ ...parsed, fields: { ...fields, assigned_to: owner } }),
    JSON.stringify({ ...parsed, fields: { ...fields, phone: '12' } }),
    JSON.stringify({ ...parsed, fields: { ...fields, notes: '\u0000' } }),
    JSON.stringify({ ...parsed, baseVersion: 0 }),
    JSON.stringify({ ...parsed, baseVersion: 1.5 }),
    JSON.stringify({ ...parsed, baseVersion: 2147483647 }),
    `{"leadId":"${leadId}","baseVersion":1,"baseVersion":2,"fields":${JSON.stringify(fields)}}`,
    `{"leadId":"${leadId}","baseVersion":1,"fields":{${JSON.stringify(fields).slice(1, -1)},"notes":"duplicate"}}`,
    ' '.repeat(32769) + body,
  ])
    expectError(call('commit', randomUUID(), invalid), '22023');
  const staleCount = receipts();
  const staleVersion = row().version;
  expectError(call('commit', randomUUID(), body), '40001');
  assert.equal(receipts(), staleCount);
  assert.equal(row().version, staleVersion);
  expectError(
    call(
      'commit',
      randomUUID(),
      JSON.stringify({ ...parsed, leadId: randomUUID() }),
    ),
    '42501',
  );
  console.log(
    'PASS: strict bounded four-field requests, duplicate JSON key denial and rollback of stale/missing targets',
  );

  run(`insert into auth.users(id,email) values(${literal(editor)},'lead-edit-fixture@example.invalid'),(${literal(branchEditor)},'lead-branch-fixture@example.invalid');
    insert into public.branches(id,organization_id,name,code) values(${literal(branch)},${literal(org)},'Lead edit fixture','LED');
    insert into public.roles(id,organization_id,key,name) values(${literal(role)},${literal(org)},'lead_edit_fixture','Lead edit fixture'),(${literal(branchRole)},${literal(org)},'lead_branch_edit_fixture','Lead branch fixture');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},r.id,p.id from public.roles r cross join public.permissions p where r.id in (${literal(role)},${literal(branchRole)}) and p.key in ('lead.view','lead.manage');
    insert into public.organization_memberships(id,organization_id,user_id,branch_id,status) values(${literal(membership)},${literal(org)},${literal(editor)},null,'active'),(${literal(branchMembership)},${literal(org)},${literal(branchEditor)},${literal(branch)},'active');
    insert into public.membership_roles(organization_id,membership_id,role_id,branch_id) values(${literal(org)},${literal(membership)},${literal(role)},null),(${literal(org)},${literal(branchMembership)},${literal(branchRole)},${literal(branch)});`);
  assert.equal(read(submission, body, editor), null);
  assert.equal(
    run(
      auth(
        `select count(*) from public.leads where organization_id=${literal(org)}`,
        branchEditor,
      ),
    ),
    '0',
  );
  expectError(call('commit', randomUUID(), original()), '42501', branchEditor);
  expectError(call('receipt', submission, body), '42501', branchEditor);
  const editorSubmission = randomUUID();
  const editorBody = original({ notes: 'Editor-owned receipt' });
  const editorAccepted = commit(editorSubmission, editorBody, editor);
  assert.equal(editorAccepted.original.scope.userId, editor);
  assert.equal(read(editorSubmission, editorBody), null);
  run(
    `delete from public.role_permissions where role_id=${literal(role)} and permission_id=(select id from public.permissions where key='lead.manage')`,
  );
  assert.deepEqual(read(editorSubmission, editorBody, editor), editorAccepted);
  expectError(call('commit', editorSubmission, editorBody), '42501', editor);
  run(
    `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.manage'`,
  );
  console.log(
    'PASS: actor-bound receipt lookup, current canonical permissions, branch-only denial and read-only recovery after write revocation',
  );

  const liveBody = original();
  for (const beforeSql of [
    `update private.universal_staging_lead_edit_scopes set enabled=false where organization_id=${literal(org)};`,
    `update private.universal_staging_lead_edit_scopes set reviewed_until=now()-interval '1 second' where organization_id=${literal(org)};`,
    `update public.organization_memberships set status='revoked' where organization_id=${literal(org)} and user_id=${literal(owner)};`,
    `update public.profiles set status='suspended' where id=${literal(owner)};`,
    `update public.leads set branch_id=${literal(branch)} where id=${literal(leadId)};update public.branches set status='inactive' where id=${literal(branch)};`,
  ])
    expectError(call('commit', randomUUID(), liveBody), '42501', owner, {
      before: beforeSql,
    });
  expectError(call('commit', randomUUID(), liveBody), '42501', owner, {
    before: `update public.leads set lifecycle='archived' where id=${literal(leadId)};`,
  });
  expectError(call('commit', randomUUID(), liveBody), '42501', owner, {
    before: 'set transaction isolation level repeatable read;',
  });
  assert.equal(row().version, JSON.parse(liveBody).baseVersion);
  console.log(
    'PASS: fresh membership/profile/branch/enrollment checks and fail-closed unsupported transaction snapshot',
  );

  const failBody = original({ notes: 'Must roll back on receipt failure' });
  const failVersion = row().version;
  const failEvents = events();
  const failReceipts = receipts();
  run(
    "create function private.universal_lead_edit_test_fail() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Injected receipt storage failure' using errcode='23514';end$$;create trigger test_fail before update on private.universal_lead_edit_receipts for each row execute function private.universal_lead_edit_test_fail();",
  );
  expectError(call('commit', randomUUID(), failBody), '23514');
  run(
    'drop trigger test_fail on private.universal_lead_edit_receipts;drop function private.universal_lead_edit_test_fail()',
  );
  assert.equal(row().version, failVersion);
  assert.equal(events(), failEvents);
  assert.equal(receipts(), failReceipts);
  run(
    "create function private.universal_lead_edit_test_fail() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Injected deferred storage failure' using errcode='23514';end$$;create constraint trigger test_fail after update on private.universal_lead_edit_receipts deferrable initially deferred for each row execute function private.universal_lead_edit_test_fail();",
  );
  expectError(call('commit', randomUUID(), failBody), '23514');
  run(
    'drop trigger test_fail on private.universal_lead_edit_receipts;drop function private.universal_lead_edit_test_fail()',
  );
  assert.equal(row().version, failVersion);
  assert.equal(events(), failEvents);
  assert.equal(receipts(), failReceipts);
  run(
    "create function private.universal_lead_edit_test_corrupt() returns trigger language plpgsql set search_path='' as $$begin new.notes:=new.notes||' changed';return new;end$$;create trigger test_corrupt before update on public.leads for each row execute function private.universal_lead_edit_test_corrupt();",
  );
  expectError(call('commit', randomUUID(), failBody), '23514');
  run(
    'drop trigger test_corrupt on public.leads;drop function private.universal_lead_edit_test_corrupt()',
  );
  assert.equal(row().version, failVersion);
  assert.equal(events(), failEvents);
  assert.equal(receipts(), failReceipts);
  console.log(
    'PASS: canonical result mismatch and immediate/deferred receipt failures roll back row, event and receipt atomically',
  );

  const concurrentBody = original({ notes: 'Concurrent duplicate' });
  const concurrentId = randomUUID();
  const concurrentVersion = row().version;
  const concurrentEvents = events();
  const concurrentReceipts = receipts();
  const holderName = 'lead_edit_lock_' + randomUUID();
  const holder = tracked(
    `begin;set local statement_timeout='20s';select id from public.organizations where id=${literal(org)} for update;select 'LOCKED';\n`,
    holderName,
    true,
  );
  await waitFor(() => holder.output().includes('LOCKED'), 'organization lock');
  const names = [
    'lead_edit_first_' + randomUUID(),
    'lead_edit_second_' + randomUUID(),
  ];
  const pair = names.map((name) =>
    tracked(auth(call('commit', concurrentId, concurrentBody)), name),
  );
  await waitFor(() => names.every(waiting), 'two concurrent duplicate writers');
  holder.child.stdin.end('commit;\n');
  assert.equal((await holder.done).code, 0);
  const duplicateResults = await Promise.all(pair.map((item) => item.done));
  for (const result of duplicateResults)
    assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(duplicateResults[0].stdout),
    JSON.parse(duplicateResults[1].stdout),
  );
  assert.equal(row().version, concurrentVersion + 1);
  assert.equal(events(), concurrentEvents + 1);
  assert.equal(receipts(), concurrentReceipts + 1);
  console.log(
    'PASS: real competing connections serialize exact duplicate submission into one canonical mutation',
  );

  const pendingBody = original({
    notes: 'Committed only after recovery observed unknown',
  });
  const pendingId = randomUUID();
  const pendingVersion = row().version;
  const pendingReceipts = receipts();
  const prefix = auth(call('commit', pendingId, pendingBody)).replace(
    /commit;$/,
    "select 'APPLIED';\n",
  );
  const pending = tracked(prefix, 'lead_edit_pending_' + randomUUID(), true);
  await waitFor(
    () => pending.output().includes('APPLIED'),
    'uncommitted canonical edit',
  );
  assert.equal(
    read(pendingId, pendingBody),
    null,
    'an uncommitted original is unknown',
  );
  assert.equal(row().version, pendingVersion);
  assert.equal(receipts(), pendingReceipts);
  const conflictName = 'lead_edit_conflict_' + randomUUID();
  const changedPending = JSON.stringify({
    ...JSON.parse(pendingBody),
    fields: {
      ...JSON.parse(pendingBody).fields,
      notes: 'Different retained input',
    },
  });
  const conflict = tracked(
    auth(call('commit', pendingId, changedPending)),
    conflictName,
  );
  await waitFor(() => waiting(conflictName), 'conflicting concurrent original');
  pending.child.stdin.end('commit;\n');
  assert.equal((await pending.done).code, 0);
  const conflictResult = await conflict.done;
  assert.notEqual(conflictResult.code, 0);
  assert.match(conflictResult.stderr, /40001/);
  const recovered = read(pendingId, pendingBody);
  assert.equal(recovered.original.body, pendingBody);
  assert.equal(row().version, pendingVersion + 1);
  assert.equal(receipts(), pendingReceipts + 1);
  console.log(
    'PASS: nonblocking read-only unknown before commit, exact recovery after commit and concurrent conflicting reuse denial',
  );

  const competingBody = original({ notes: 'First base-version owner' });
  const competingVersion = row().version;
  const baseResults = await Promise.all([
    tracked(
      auth(call('commit', randomUUID(), competingBody)),
      'lead_edit_base_a_' + randomUUID(),
    ).done,
    tracked(
      auth(call('commit', randomUUID(), competingBody)),
      'lead_edit_base_b_' + randomUUID(),
    ).done,
  ]);
  assert.equal(baseResults.filter((result) => result.code === 0).length, 1);
  assert.match(baseResults.find((result) => result.code !== 0).stderr, /40001/);
  assert.equal(row().version, competingVersion + 1);
  console.log(
    'PASS: different submissions competing for one base version cannot both mutate',
  );

  const revokedBody = original({
    notes: 'Must not survive revocation while waiting',
  });
  const revokedVersion = row().version;
  const revokeHolder = tracked(
    // The canonical settings trigger takes the organization lock before a
    // grant change. Keep this real revocation uncommitted while the writer's
    // initial read still sees the old permission, then commit during its wait.
    `begin;set local statement_timeout='20s';delete from public.role_permissions where role_id=${literal(role)} and permission_id=(select id from public.permissions where key='lead.manage');select 'LOCKED';\n`,
    'lead_edit_revoke_holder_' + randomUUID(),
    true,
  );
  await waitFor(
    () => revokeHolder.output().includes('LOCKED'),
    'revocation barrier lock',
  );
  const revokedName = 'lead_edit_revoked_' + randomUUID();
  const revoked = tracked(
    auth(call('commit', randomUUID(), revokedBody), editor),
    revokedName,
  );
  await waitFor(() => waiting(revokedName), 'writer awaiting canonical lock');
  revokeHolder.child.stdin.end('commit;\n');
  assert.equal((await revokeHolder.done).code, 0);
  const revokedResult = await revoked.done;
  assert.notEqual(revokedResult.code, 0);
  assert.match(revokedResult.stderr, /42501/);
  assert.equal(row().version, revokedVersion);
  run(
    `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.manage'`,
  );
  console.log(
    'PASS: a real committed permission revocation during canonical lock wait prevents the edit',
  );

  run(
    "create function private.universal_lead_edit_test_pause() returns trigger language plpgsql set search_path='' as $$begin perform pg_advisory_xact_lock(732113,48253);return new;end$$;create trigger test_pause before update on public.leads for each row execute function private.universal_lead_edit_test_pause();",
  );
  const lateBody = original({
    notes: 'Canonical edit precedes a serialized actor suspension',
  });
  const lateVersion = row().version;
  const lateReceipts = receipts();
  const lateEvents = events();
  const pause = tracked(
    "begin;set local statement_timeout='20s';select pg_advisory_xact_lock(732113,48253);select 'LOCKED';\n",
    'lead_edit_late_holder_' + randomUUID(),
    true,
  );
  await waitFor(
    () => pause.output().includes('LOCKED'),
    'in-flight edit barrier',
  );
  const lateName = 'lead_edit_late_' + randomUUID();
  const late = tracked(
    auth(call('commit', randomUUID(), lateBody), editor),
    lateName,
  );
  await waitFor(() => waiting(lateName), 'writer inside canonical crm_save');
  // Existing dependency guards also serialize this actor suspension on the
  // organization lock. It must not be described as committed revocation yet.
  const suspensionName = 'lead_edit_actor_suspend_' + randomUUID();
  const suspension = tracked(
    `update public.profiles set status='suspended' where id=${literal(editor)}`,
    suspensionName,
  );
  await waitFor(() => waiting(suspensionName), 'serialized actor suspension');
  assert.equal(
    run(`select status from public.profiles where id=${literal(editor)}`),
    'active',
  );
  pause.child.stdin.end('commit;\n');
  assert.equal((await pause.done).code, 0);
  const lateResult = await late.done;
  assert.equal(lateResult.code, 0, lateResult.stderr);
  assert.equal((await suspension.done).code, 0);
  assert.equal(row().version, lateVersion + 1);
  assert.equal(receipts(), lateReceipts + 1);
  assert.equal(events(), lateEvents + 1);
  expectError(call('receipt', editorSubmission, editorBody), '42501', editor);
  console.log(
    'PASS: existing canonical locks serialize actor suspension after the in-flight accepted edit',
  );

  const inFlightBody = original({
    notes: 'Must roll back if staging retires inside crm_save',
  });
  const inFlightVersion = row().version;
  const inFlightCount = receipts();
  const inFlightEvents = events();
  const inFlightPause = tracked(
    "begin;set local statement_timeout='20s';select pg_advisory_xact_lock(732113,48253);select 'LOCKED';\n",
    'lead_edit_inflight_holder_' + randomUUID(),
    true,
  );
  await waitFor(
    () => inFlightPause.output().includes('LOCKED'),
    'in-flight enrollment barrier',
  );
  const inFlightName = 'lead_edit_enroll_' + randomUUID();
  const inFlight = tracked(
    auth(call('commit', randomUUID(), inFlightBody)),
    inFlightName,
  );
  await waitFor(
    () => waiting(inFlightName),
    'canonical writer awaiting enrollment decision',
  );
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=false where organization_id=${literal(org)}`,
  );
  inFlightPause.child.stdin.end('commit;\n');
  assert.equal((await inFlightPause.done).code, 0);
  const inFlightResult = await inFlight.done;
  assert.notEqual(inFlightResult.code, 0);
  assert.match(inFlightResult.stderr, /42501/);
  assert.equal(row().version, inFlightVersion);
  assert.equal(receipts(), inFlightCount);
  assert.equal(events(), inFlightEvents);
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=true where organization_id=${literal(org)}`,
  );
  run(
    'drop trigger test_pause on public.leads;drop function private.universal_lead_edit_test_pause()',
  );
  console.log(
    'PASS: post-writer fresh authority check rolls back staging retirement during canonical execution',
  );

  run(
    "create function private.universal_lead_edit_test_receipt_pause() returns trigger language plpgsql set search_path='' as $$begin perform pg_advisory_xact_lock(732113,48254);return new;end$$;create trigger test_receipt_pause after update on private.universal_lead_edit_receipts for each row execute function private.universal_lead_edit_test_receipt_pause();",
  );
  const receiptBody = original({
    notes: 'Must not outlive staging retirement during receipt storage',
  });
  const receiptVersion = row().version;
  const receiptEvents = events();
  const receiptCount = receipts();
  const receiptPause = tracked(
    "begin;set local statement_timeout='20s';select pg_advisory_xact_lock(732113,48254);select 'LOCKED';\n",
    'lead_edit_receipt_holder_' + randomUUID(),
    true,
  );
  await waitFor(
    () => receiptPause.output().includes('LOCKED'),
    'receipt completion barrier',
  );
  const receiptName = 'lead_edit_receipt_pending_' + randomUUID();
  const receiptPending = tracked(
    auth(call('commit', randomUUID(), receiptBody)),
    receiptName,
  );
  await waitFor(
    () => waiting(receiptName),
    'writer inside durable receipt completion',
  );
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=false where organization_id=${literal(org)}`,
  );
  receiptPause.child.stdin.end('commit;\n');
  assert.equal((await receiptPause.done).code, 0);
  const receiptResult = await receiptPending.done;
  assert.notEqual(receiptResult.code, 0);
  assert.match(receiptResult.stderr, /42501/);
  assert.equal(row().version, receiptVersion);
  assert.equal(events(), receiptEvents);
  assert.equal(receipts(), receiptCount);
  run(
    'drop trigger test_receipt_pause on private.universal_lead_edit_receipts;drop function private.universal_lead_edit_test_receipt_pause()',
  );
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=true where organization_id=${literal(org)}`,
  );
  console.log(
    'PASS: retirement during durable receipt storage rolls back before commit rather than merely hiding a late result',
  );

  assert.deepEqual(
    read(submission, body),
    accepted,
    'later accepted edits never rewrite the old exact receipt',
  );
  console.log(
    'PASS: historical exact receipt survives subsequent lead versions without reconstructing an original',
  );

  const deletedSubmission = randomUUID();
  const deletedBody = original(
    { notes: 'Receipt must survive lead deletion' },
    otherLead,
  );
  const deletedAccepted = commit(deletedSubmission, deletedBody);
  const deletedRow = JSON.parse(
    run(
      `select to_jsonb(l) from public.leads l where id=${literal(otherLead)}`,
    ),
  );
  const beforeDeleteReceipts = receipts();
  run(
    auth(
      `select public.crm_delete_lead(${literal(org)},${literal(JSON.stringify({ id: otherLead, version: deletedRow.version }))}::jsonb)`,
    ),
  );
  assert.equal(
    run(`select count(*) from public.leads where id=${literal(otherLead)}`),
    '0',
  );
  assert.equal(
    receipts(),
    beforeDeleteReceipts,
    'lead deletion cannot forget an accepted submission',
  );
  expectError(call('receipt', deletedSubmission, deletedBody), '42501');
  // A privileged fixture recreates the UUID/base version. Ordinary canonical
  // lead creation does not accept a caller-selected absent record ID.
  run(`insert into public.leads(id,organization_id,version,lead_number,name,phone,source_id,stage_id)
    values(${literal(otherLead)},${literal(org)},${JSON.parse(deletedBody).baseVersion},'UNIVERSAL-EDIT-RECREATED','Recreated untouched lead','+91 90000 00002',${literal(deletedRow.source_id)},${literal(deletedRow.stage_id)})`);
  assert.deepEqual(commit(deletedSubmission, deletedBody), deletedAccepted);
  assert.deepEqual(read(deletedSubmission, deletedBody), deletedAccepted);
  const recreated = JSON.parse(
    run(
      `select to_jsonb(l) from public.leads l where id=${literal(otherLead)}`,
    ),
  );
  assert.equal(recreated.name, 'Recreated untouched lead');
  assert.equal(recreated.version, JSON.parse(deletedBody).baseVersion);
  assert.equal(receipts(), beforeDeleteReceipts);
  console.log(
    'PASS: canonical lead deletion and same-UUID/base recreation cannot replay a retained submission',
  );

  const retainedBeforeReset = receipts();
  run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    do $proof$ declare preview jsonb; begin
      preview := public.owner_test_data_reset_preview(${literal(org)});
      if (preview->'counts'->>'private.universal_lead_edit_receipts')::integer is distinct from ${retainedBeforeReset}
      then raise exception 'Reset preview omitted retained lead receipts';end if;
      perform public.owner_test_data_reset_execute(${literal(org)},preview->>'required_phrase',preview->>'signature');
      if exists(select 1 from private.universal_lead_edit_receipts where organization_id=${literal(org)})
        or exists(select 1 from private.universal_staging_lead_edit_scopes where organization_id=${literal(org)})
      then raise exception 'Explicit owner reset did not clear its reviewed targets';end if;
    end $proof$;rollback;`);
  assert.equal(receipts(), retainedBeforeReset);
  console.log(
    'PASS: existing explicit owner reset clears retained receipts and write enrollment inside a rolled-back disposable proof',
  );
} finally {
  for (const child of processes) child.kill('SIGTERM');
  run('drop database "' + database + '" with (force)', base);
}
