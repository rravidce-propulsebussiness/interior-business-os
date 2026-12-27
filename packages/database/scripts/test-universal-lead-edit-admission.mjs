import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

// Fresh disposable loopback database only. No hosted credentials, enrollment
// or production writer is used. The SQL source and old receipt wire stay intact.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'lead_edit_admission_' + randomUUID().replaceAll('-', '');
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
const editor = randomUUID();
const branchEditor = randomUUID();
const branch = randomUUID();
const role = randomUUID();
const branchRole = randomUUID();
const membership = randomUUID();
const branchMembership = randomUUID();
const requestId = randomUUID();
const auth = (sql, actor = owner, options = {}) =>
  `begin isolation level read committed${options.readOnly ? ' read only' : ''};set local statement_timeout='12s';${options.before ?? ''}` +
  `set local request.jwt.claim.sub=${literal(actor)};set local role ${options.anon ? 'anon' : 'authenticated'};${sql};commit;`;
function expectError(sql, code, actor = owner, options = {}) {
  const result = execute(auth(sql, actor, options));
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
}
const directory = mkdtempSync(join(tmpdir(), 'lead-edit-admission-contract-'));
const contractPath = join(directory, 'contract.mjs');
await build({
  entryPoints: ['packages/core/src/universal-lead-edit-admission.ts'],
  outfile: contractPath,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
});
const contract = await import(pathToFileURL(contractPath).href);
const children = new Set();
function child(sql, name, open = false) {
  assert.ok(Buffer.byteLength(name) <= 63);
  const process = spawn(bin, args(), {
    env: { ...globalThis.process.env, PGAPPNAME: name },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.add(process);
  process.once('exit', () => children.delete(process));
  let stdout = '';
  let stderr = '';
  process.stdout.on('data', (part) => {
    stdout += part;
  });
  process.stderr.on('data', (part) => {
    stderr += part;
  });
  const done = new Promise((resolve, reject) => {
    process.once('error', reject);
    process.once('exit', (code) =>
      resolve({ code, stdout: stdout.trim(), stderr }),
    );
  });
  if (open) process.stdin.write(sql);
  else process.stdin.end(sql);
  return { process, done, output: () => stdout };
}
async function until(check, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    if (check()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for ' + label);
}
const blocked = (name) =>
  run(
    `select count(*) from pg_stat_activity where application_name=${literal(name)} and wait_event_type='Lock'`,
  ) === '1';
async function hold(sql, action) {
  const holder = child(
    `begin;set local statement_timeout='20s';${sql};select 'LOCKED';\n`,
    'admission_hold_' + randomUUID(),
    true,
  );
  await until(() => holder.output().includes('LOCKED'), 'lock holder');
  let released = false;
  const release = async () => {
    if (!released) {
      released = true;
      holder.process.stdin.end('commit;\n');
    }
    const result = await holder.done;
    assert.equal(result.code, 0, result.stderr);
  };
  try {
    await action(release);
  } finally {
    await release();
  }
}

run('create database "' + database + '"', base);
try {
  const initialized = spawnSync(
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
  assert.equal(initialized.status, 0, initialized.stderr);
  console.log(
    'PASS: fresh canonical migrations and seeds on a disposable local database',
  );
  const leadId = run(
    `select id from public.leads where organization_id=${literal(org)} and lifecycle='open' order by id limit 1`,
  );
  assert.match(leadId, /^[a-f0-9-]{36}$/);
  const call = (purpose = 'command', organization = org, id = leadId) =>
    `select public.universal_lead_edit_admission(${literal(organization)},${literal(id)},${literal(purpose)})`;
  const decode = (raw, purpose = 'command', actor = owner) =>
    contract.decodeUniversalLeadEditAdmission(
      { ...raw, requestId },
      {
        version: 1,
        requestId,
        scope: { userId: actor, organizationId: org },
        leadId,
        purpose,
      },
    );
  const admission = (purpose = 'command', actor = owner) =>
    decode(
      JSON.parse(run(auth(call(purpose), actor, { readOnly: true }))),
      purpose,
      actor,
    );
  const readAuthority = () =>
    JSON.parse(
      run(
        auth(
          `select public.universal_lead_read_v2_authority(${literal(org)})`,
          owner,
          { readOnly: true },
        ),
      ),
    );
  const row = () =>
    JSON.parse(
      run(`select to_jsonb(l) from public.leads l where id=${literal(leadId)}`),
    );
  const counts = () =>
    run(
      `select jsonb_build_array((select count(*) from private.universal_lead_edit_receipts),(select count(*) from public.lead_activities),(select count(*) from private.mobile_project_feed_pending),(select count(*) from private.universal_lead_read_v2_pending))`,
    );
  const generation = () =>
    run(
      `select generation from private.universal_staging_lead_edit_scopes where organization_id=${literal(org)}`,
    );
  const editConfig = `private.universal_staging_lead_edit_scopes where organization_id=${literal(org)}`;
  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_edit_admission(uuid,uuid,text)'::regprocedure",
    ),
    's:true',
  );
  assert.equal(
    run(
      "select relrowsecurity and relforcerowsecurity from pg_class where oid='private.universal_staging_lead_edit_scopes'::regclass",
    ),
    't',
  );
  expectError(call(), '42501');
  expectError(call(), '42501', owner, { anon: true });
  expectError(
    'select * from private.universal_staging_lead_edit_scopes',
    '42501',
  );
  expectError(call('other'), '22023');
  run(
    `insert into private.universal_staging_read_scopes(organization_id,enabled,reviewed_until,lease_seconds) values(${literal(org)},true,now()+interval '1 day',900)`,
  );
  expectError(call(), '42501');
  const supplied = randomUUID();
  run(
    `insert into private.universal_staging_lead_edit_scopes(organization_id,enabled,reviewed_until,generation) values(${literal(org)},true,now()+interval '1 day',${literal(supplied)})`,
  );
  assert.notEqual(generation(), supplied);
  expectError(call('command', otherOrg), '42501');
  expectError(call('command', org, randomUUID()), '42501');
  console.log(
    'PASS: default-off independent enrollment, FORCE RLS, anonymous/tenant/target denial and forced insert incarnation',
  );

  const raw = {
    name: '  Raw lead  ',
    phone: '+91 90000 00000',
    location: '  Chennai  ',
    notes: 'First line\n保留🙂\n  End  ',
  };
  run(
    `update public.leads set name=${literal(raw.name)},phone=${literal(raw.phone)},location=${literal(raw.location)},notes=${literal(raw.notes)} where id=${literal(leadId)}`,
  );
  const beforeRow = row();
  const beforeCounts = counts();
  const readBefore = readAuthority();
  const issued = admission();
  const repeated = admission();
  assert.deepEqual(issued.baseline, {
    leadId,
    baseVersion: beforeRow.version,
    fields: raw,
  });
  assert.deepEqual(issued.authority.capabilities[0].actions, [
    'draft:read',
    'draft:write',
    'command:create',
  ]);
  assert.deepEqual(
    issued.authority.readAuthority.capabilities,
    readBefore.capabilities,
  );
  assert.equal(
    issued.authority.readAuthority.fingerprint,
    readBefore.fingerprint,
  );
  assert.equal(
    issued.authority.observedAt,
    issued.authority.readAuthority.observedAt,
  );
  assert.equal(issued.authority.fingerprint, repeated.authority.fingerprint);
  assert.ok(
    Date.parse(issued.authority.expiresAt) -
      Date.parse(issued.authority.observedAt) <=
      300000,
  );
  assert.deepEqual(row(), beforeRow);
  assert.equal(counts(), beforeCounts);
  const recovery = admission('receipt-recovery');
  assert.equal(recovery.baseline, null);
  assert.deepEqual(recovery.authority.capabilities[0].actions, [
    'receipt:read',
  ]);
  assert.equal('baseVersion' in recovery.authority.capabilities[0], false);
  console.log(
    'PASS: read-only exact raw baseline, separate target draft/command versus receipt capability and unchanged read-v2 grant',
  );

  let oldGeneration = generation();
  let oldFingerprint = admission().authority.fingerprint;
  run(
    `update private.universal_staging_lead_edit_scopes set generation=${literal(oldGeneration)} ${editConfig.slice('private.universal_staging_lead_edit_scopes'.length)}`,
  );
  assert.notEqual(generation(), oldGeneration);
  assert.notEqual(admission().authority.fingerprint, oldFingerprint);
  oldGeneration = generation();
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=false where organization_id=${literal(org)}`,
  );
  expectError(call(), '42501');
  const disabled = generation();
  assert.notEqual(disabled, oldGeneration);
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=true,generation=${literal(oldGeneration)} where organization_id=${literal(org)}`,
  );
  assert.notEqual(generation(), oldGeneration);
  assert.notEqual(generation(), disabled);
  oldGeneration = generation();
  oldFingerprint = admission().authority.fingerprint;
  run(`delete from ${editConfig}`);
  expectError(call(), '42501');
  run(
    `insert into private.universal_staging_lead_edit_scopes(organization_id,enabled,reviewed_until,generation) values(${literal(org)},true,now()+interval '1 day',${literal(oldGeneration)})`,
  );
  assert.notEqual(generation(), oldGeneration);
  assert.notEqual(admission().authority.fingerprint, oldFingerprint);
  assert.equal(readAuthority().fingerprint, readBefore.fingerprint);
  console.log(
    'PASS: insert/update/disable/re-enable/delete-recreate enrollment ABA rotates only the edit incarnation',
  );

  run(
    `update private.universal_staging_read_scopes set lease_seconds=60 where organization_id=${literal(org)}`,
  );
  let limited = admission();
  assert.ok(
    Date.parse(limited.authority.expiresAt) <=
      Date.parse(limited.authority.readAuthority.expiresAt),
  );
  assert.ok(
    Date.parse(limited.authority.expiresAt) -
      Date.parse(limited.authority.observedAt) <=
      60000,
  );
  run(
    `update private.universal_staging_read_scopes set lease_seconds=900 where organization_id=${literal(org)};update private.universal_staging_lead_edit_scopes set reviewed_until=now()+interval '30 seconds' where organization_id=${literal(org)}`,
  );
  limited = admission();
  assert.ok(
    Date.parse(limited.authority.expiresAt) <=
      Date.parse(limited.authority.editEnrollment.reviewedUntil),
  );
  assert.ok(
    Date.parse(limited.authority.expiresAt) -
      Date.parse(limited.authority.observedAt) <=
      30000,
  );
  run(
    `update private.universal_staging_lead_edit_scopes set reviewed_until=now()+interval '1 day' where organization_id=${literal(org)}`,
  );
  console.log(
    'PASS: original read deadline, private write review deadline and 300-second cap are all enforced',
  );

  run(`insert into auth.users(id,email) values(${literal(editor)},'edit-admission-editor@example.invalid'),(${literal(branchEditor)},'edit-admission-branch@example.invalid');
    insert into public.branches(id,organization_id,name,code) values(${literal(branch)},${literal(org)},'Admission fixture','ADM');
    insert into public.roles(id,organization_id,key,name) values(${literal(role)},${literal(org)},'edit_admission_fixture','Admission fixture'),(${literal(branchRole)},${literal(org)},'edit_admission_branch_fixture','Branch fixture');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},r.id,p.id from public.roles r cross join public.permissions p where r.id in (${literal(role)},${literal(branchRole)}) and p.key in ('lead.view','lead.manage');
    insert into public.organization_memberships(id,organization_id,user_id,branch_id,status) values(${literal(membership)},${literal(org)},${literal(editor)},null,'active'),(${literal(branchMembership)},${literal(org)},${literal(branchEditor)},${literal(branch)},'active');
    insert into public.membership_roles(organization_id,membership_id,role_id,branch_id) values(${literal(org)},${literal(membership)},${literal(role)},null),(${literal(org)},${literal(branchMembership)},${literal(branchRole)},${literal(branch)});`);
  assert.equal(admission('command', editor).scope.userId, editor);
  expectError(call(), '42501', branchEditor);
  expectError(call('receipt-recovery'), '42501', branchEditor);
  run(
    `delete from public.role_permissions where role_id=${literal(role)} and permission_id=(select id from public.permissions where key='lead.manage')`,
  );
  expectError(call(), '42501', editor);
  assert.deepEqual(
    admission('receipt-recovery', editor).authority.capabilities[0].actions,
    ['receipt:read'],
  );
  run(
    `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.manage'`,
  );
  for (const mutation of [
    `update public.organization_memberships set status='revoked' where id=${literal(membership)};`,
    `update public.profiles set status='suspended' where id=${literal(editor)};`,
  ])
    expectError(call(), '42501', editor, { before: mutation });
  console.log(
    'PASS: canonical current manage/view authority, actor scope, branch-only denial and recovery after manage revocation',
  );

  for (const [key, length] of [
    ['name', 121],
    ['phone', 33],
    ['location', 201],
    ['notes', 2001],
  ]) {
    const oversized =
      key === 'phone' ? raw.phone.padEnd(length, ' ') : 'x'.repeat(length);
    run(
      `update public.leads set ${key}=${literal(oversized)} where id=${literal(leadId)}`,
    );
    expectError(call(), '22023');
    assert.equal(admission('receipt-recovery').baseline, null);
    run(
      `update public.leads set ${key}=${literal(raw[key])} where id=${literal(leadId)}`,
    );
  }
  run(
    `update public.leads set lifecycle='archived' where id=${literal(leadId)}`,
  );
  expectError(call(), '42501');
  assert.equal(
    admission('receipt-recovery').authority.target.lifecycle,
    'archived',
  );
  run(`update public.leads set lifecycle='open' where id=${literal(leadId)}`);
  const originalVersion = row().version;
  run(`update public.leads set version=2147483647 where id=${literal(leadId)}`);
  expectError(call(), '22023');
  assert.equal(
    admission('receipt-recovery').authority.target.currentVersion,
    2147483647,
  );
  run(
    `update public.leads set version=${originalVersion} where id=${literal(leadId)}`,
  );
  console.log(
    'PASS: oversized existing fields fail without truncation; archived/max-version targets remain receipt-only',
  );

  let previous = admission();
  run(
    `update public.leads set notes=notes||' changed without version' where id=${literal(leadId)}`,
  );
  let next = admission();
  assert.equal(
    next.authority.target.currentVersion,
    previous.authority.target.currentVersion,
  );
  assert.notEqual(next.authority.fingerprint, previous.authority.fingerprint);
  assert.equal(
    contract.sameUniversalLeadEditAdmissionIdentity(previous, next),
    false,
  );
  previous = next;
  run(
    `update public.leads set branch_id=${literal(branch)} where id=${literal(leadId)}`,
  );
  next = admission();
  assert.notEqual(next.authority.fingerprint, previous.authority.fingerprint);
  assert.equal(next.authority.capabilities[0].scope.branchId, branch);
  run(
    `update public.branches set status='inactive' where id=${literal(branch)}`,
  );
  expectError(call(), '42501');
  expectError(call('receipt-recovery'), '42501');
  run(`update public.branches set status='active' where id=${literal(branch)}`);
  console.log(
    'PASS: target version/branch/lifecycle and same-version raw field changes are bound by issuance identity',
  );

  const editorAdmission = admission('command', editor);
  const original = JSON.stringify(
    {
      ...editorAdmission.baseline,
      fields: {
        ...editorAdmission.baseline.fields,
        notes: 'Accepted exact old original\n  retained  ',
      },
    },
    null,
    2,
  );
  const submission = randomUUID();
  const accepted = JSON.parse(
    run(
      auth(
        `select public.universal_lead_edit_commit(${literal(org)},${literal(submission)},${literal(original)})`,
        editor,
      ),
    ),
  );
  assert.equal(accepted.original.body, original);
  const afterCommit = admission('receipt-recovery', editor);
  assert.equal(
    afterCommit.authority.target.currentVersion,
    editorAdmission.baseline.baseVersion + 1,
  );
  run(
    `delete from public.role_permissions where role_id=${literal(role)} and permission_id=(select id from public.permissions where key='lead.manage')`,
  );
  const newerRecovery = admission('receipt-recovery', editor);
  assert.equal(newerRecovery.baseline, null);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.universal_lead_edit_receipt_read(${literal(org)},${literal(submission)},${literal(original)})`,
          editor,
          { readOnly: true },
        ),
      ),
    ),
    accepted,
  );
  const savedCounts = counts();
  const savedRow = row();
  run(
    `update private.universal_staging_lead_edit_scopes set enabled=false where organization_id=${literal(org)};update private.universal_staging_lead_edit_scopes set enabled=true where organization_id=${literal(org)}`,
  );
  admission('receipt-recovery', editor);
  assert.equal(
    run(
      auth(
        `select public.universal_lead_edit_receipt_read(${literal(org)},${literal(randomUUID())},${literal(original)}) is null`,
        editor,
        { readOnly: true },
      ),
    ),
    't',
  );
  assert.deepEqual(row(), savedRow);
  assert.equal(counts(), savedCounts);
  expectError(call(), '42501', editor);
  console.log(
    'PASS: unchanged exact canonical receipt recovers older originals; absent receipt and re-enrollment never execute a writer',
  );

  expectError(call(), '40001', owner, {
    before: `update public.leads set notes=notes||' pending' where id=${literal(leadId)};`,
  });
  expectError(call(), '42501', owner, {
    before: 'set transaction isolation level repeatable read;',
  });
  await hold(
    `select id from public.organizations where id=${literal(org)} for update;select id from public.leads where id=${literal(leadId)} for update;select organization_id from ${editConfig} for update`,
    async () => {
      const before = counts();
      const observed = admission();
      assert.equal(observed.authority.target.leadId, leadId);
      assert.equal(counts(), before);
    },
  );
  console.log(
    'PASS: pending own writes and unsupported snapshot isolation fail; admission takes no conflicting organization/lead/enrollment row lock',
  );

  // Test-only barrier inside the reused scope helper. No production function
  // source is changed; the wrapper is restored before completing this fixture.
  run(`alter function private.universal_lead_edit_scope(uuid,uuid,boolean) rename to universal_lead_edit_scope_unblocked;
    create function private.universal_lead_edit_scope(p_org uuid,p_lead uuid,p_submit boolean) returns public.leads language plpgsql stable security definer set search_path='' as $$begin perform pg_advisory_xact_lock(21400,41);return private.universal_lead_edit_scope_unblocked(p_org,p_lead,p_submit);end$$;
    revoke all on function private.universal_lead_edit_scope(uuid,uuid,boolean) from public,anon,authenticated;`);
  try {
    const before = admission();
    await hold('select pg_advisory_xact_lock(21400,41)', async (release) => {
      const name = 'admission_snapshot_' + randomUUID();
      const pending = child(auth(call(), owner, { readOnly: true }), name);
      await until(() => blocked(name), 'admission MVCC barrier');
      run(
        `update public.leads set notes=notes||' committed during read',version=version+1 where id=${literal(leadId)};update private.universal_staging_lead_edit_scopes set reviewed_until=now()+interval '2 days' where organization_id=${literal(org)}`,
      );
      await release();
      const result = await pending.done;
      assert.equal(result.code, 0, result.stderr);
      const stale = decode(JSON.parse(result.stdout));
      assert.equal(stale.authority.fingerprint, before.authority.fingerprint);
      assert.deepEqual(stale.baseline, before.baseline);
      const latest = admission();
      assert.notEqual(
        latest.authority.editEnrollment.generation,
        stale.authority.editEnrollment.generation,
      );
      assert.equal(
        latest.authority.target.currentVersion,
        stale.authority.target.currentVersion + 1,
      );
      assert.equal(
        contract.sameUniversalLeadEditAdmissionIdentity(stale, latest),
        false,
      );
    });
    console.log(
      'PASS: real blocked read/concurrent committed row and enrollment change stays one MVCC observation; final recheck detects the change',
    );
    run(
      `update private.universal_staging_lead_edit_scopes set reviewed_until=now()+interval '1 second' where organization_id=${literal(org)}`,
    );
    await hold('select pg_advisory_xact_lock(21400,41)', async (release) => {
      const name = 'admission_deadline_' + randomUUID();
      const pending = child(auth(call(), owner, { readOnly: true }), name);
      await until(() => blocked(name), 'admission deadline barrier');
      await until(
        () =>
          run(`select reviewed_until<=clock_timestamp() from ${editConfig}`) ===
          't',
        'private enrollment expiry',
      );
      await release();
      const result = await pending.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501/);
    });
    console.log(
      'PASS: private review expiry crossed during a blocked admission is denied without issuing stale authority',
    );
  } finally {
    run(
      'drop function private.universal_lead_edit_scope(uuid,uuid,boolean);alter function private.universal_lead_edit_scope_unblocked(uuid,uuid,boolean) rename to universal_lead_edit_scope',
    );
  }
  if (
    process.argv.includes('--generate-types') ||
    process.argv.includes('--check-types')
  ) {
    const generate = spawnSync(
      process.execPath,
      [
        'packages/database/scripts/generate-types.mjs',
        ...(process.argv.includes('--check-types') ? ['--check'] : []),
      ],
      {
        encoding: 'utf8',
        timeout: 90000,
        env: { ...process.env, TEST_DATABASE_URL: connection },
      },
    );
    assert.equal(generate.status, 0, generate.stderr);
    console.log(
      'PASS: PostgreSQL-generated public RPC catalog ' +
        (process.argv.includes('--check-types') ? 'matches' : 'updated'),
    );
  }
} finally {
  for (const process of children) process.kill('SIGTERM');
  run(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname=${literal(database)} and pid<>pg_backend_pid()`,
    base,
  );
  run('drop database if exists "' + database + '"', base);
  rmSync(directory, { recursive: true, force: true });
}
