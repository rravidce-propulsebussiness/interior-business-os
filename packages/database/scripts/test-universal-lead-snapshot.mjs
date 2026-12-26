import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

// This suite creates and drops its own fresh local database. It never touches
// an existing tenant database, a hosted Supabase project or real credentials.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'universal_lead_' + randomUUID().replaceAll('-', '');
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
function run(sql, url = connection) {
  const result = spawnSync(bin, args(url), {
    input: sql,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(String(result.error ?? '') + '\n' + result.stderr);
  return result.stdout.trim();
}
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const otherOrg = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const owner = '11111111-1111-4111-8111-111111111111';
const branchReader = '66666666-6666-4666-8666-666666666666';
const branch = '77777777-7777-4777-8777-777777777777';
const role = '88888888-8888-4888-8888-888888888888';
const member = '99999999-9999-4999-8999-999999999999';
const snapshotCall = `select public.universal_lead_snapshot(${literal(org)})`;
const authorityCall = `select public.universal_lead_authority(${literal(org)})`;
const auth = (sql, actor = owner, before = '') =>
  `begin isolation level read committed;set local statement_timeout='30s';${before}` +
  `set local request.jwt.claim.sub=${literal(actor)};set local role authenticated;${sql};commit;`;
const snapshot = () => JSON.parse(run(auth(snapshotCall)));
const authority = () => JSON.parse(run(auth(authorityCall)));
function expectError(
  sql,
  code,
  { actor = owner, before = '', anon = false } = {},
) {
  const result = spawnSync(bin, args(), {
    input:
      `begin;set local statement_timeout='30s';${before}` +
      `set local request.jwt.claim.sub=${literal(actor)};set local role ${anon ? 'anon' : 'authenticated'};${sql};rollback;`,
    encoding: 'utf8',
    timeout: 40000,
  });
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
}
function processSql(sql, applicationName) {
  const child = spawn(bin, args(), {
    env: { ...process.env, PGAPPNAME: applicationName },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  let errors = '';
  child.stdout.on('data', (part) => {
    output += part;
  });
  child.stderr.on('data', (part) => {
    errors += part;
  });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve(output.trim()) : reject(new Error(errors)),
    );
  });
  child.stdin.end(sql);
  return { child, done };
}
async function waitFor(check, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (check()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for ' + label);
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
  const generated = spawnSync(
    process.execPath,
    ['packages/database/scripts/generate-types.mjs', '--check'],
    {
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, TEST_DATABASE_URL: connection },
    },
  );
  assert.equal(generated.status, 0, generated.stderr);
  console.log('PASS: fresh schema, repeatable seeds and generated RPC types');

  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_snapshot(uuid)'::regprocedure",
    ),
    's:false',
  );
  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_authority(uuid)'::regprocedure",
    ),
    's:true',
  );
  assert.equal(
    run(
      "select relrowsecurity and relforcerowsecurity from pg_class where oid='private.universal_staging_read_scopes'::regclass",
    ),
    't',
  );
  expectError(snapshotCall, '42501');
  expectError(snapshotCall, '42501', { anon: true });
  expectError('select * from private.universal_staging_read_scopes', '42501');
  expectError(
    `insert into private.universal_staging_read_scopes(organization_id,enabled,reviewed_until,lease_seconds) values(${literal(org)},true,now()+interval '1 day',900)`,
    '42501',
  );
  run(
    `insert into private.universal_staging_read_scopes(organization_id,enabled,reviewed_until,lease_seconds) values(${literal(org)},true,now()+interval '2 days',900)`,
  );
  expectError(
    `select public.universal_lead_snapshot(${literal(otherOrg)})`,
    '42501',
  );
  expectError(snapshotCall, '42501', { actor: '' });
  console.log(
    'PASS: direct RPC disabled by default, private configuration and tenant isolation',
  );

  const first = snapshot();
  assert.deepEqual(first.scope, { userId: owner, organizationId: org });
  assert.equal(first.authority.issuer, 'business-os/universal-lead-read-v1');
  assert.deepEqual(first.authority.capabilities, [
    {
      domain: 'lead',
      projection: 'lead-root-v1',
      scope: { kind: 'organization' },
      read: true,
    },
  ]);
  assert.equal(first.snapshot.kind, 'snapshot');
  assert.equal(first.snapshot.complete, true);
  assert.equal(first.snapshot.deletionsAuthoritative, true);
  assert.equal(first.snapshot.recordCount, first.snapshot.records.length);
  assert.ok(first.snapshot.recordCount > 0);
  const exactKeys = [
    'id',
    'organization_id',
    'version',
    'updated_at',
    'lead_number',
    'name',
    'phone',
    'email',
    'location',
    'lifecycle',
    'stage_id',
    'source_id',
    'assigned_to',
    'branch_id',
    'priority',
    'next_follow_up_at',
    'notes',
  ].sort();
  for (const row of first.snapshot.records) {
    assert.deepEqual(Object.keys(row).sort(), exactKeys);
    assert.equal(row.organization_id, org);
    assert.ok(row.version > 0);
  }
  assert.deepEqual(
    first.snapshot.records.map((row) => row.id),
    first.snapshot.records.map((row) => row.id).sort(),
  );
  const realHead = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'lead',0,null,1)`,
      ),
    ),
  );
  assert.deepEqual(first.snapshot.cursor, {
    generation: realHead.generation,
    revision: realHead.headRevision,
  });
  assert.equal(
    first.snapshot.recordCount,
    Number(
      run(
        auth(
          `select count(*) from public.leads where organization_id=${literal(org)}`,
        ),
      ),
    ),
  );
  const observed = Date.parse(first.authority.observedAt);
  const expires = Date.parse(first.authority.expiresAt);
  assert.ok(expires > observed && expires - observed <= 900000);
  assert.equal(
    authority().fingerprint,
    first.authority.fingerprint,
    'observation time must not rotate authority',
  );
  console.log(
    'PASS: complete fixed RLS body set, real cursor and server-bounded stable authority',
  );

  run(`insert into auth.users(id,email) values(${literal(branchReader)},'universal-branch-fixture@example.invalid');
    insert into public.branches(id,organization_id,name,code) values(${literal(branch)},${literal(org)},'Scope fixture','UV3');
    insert into public.roles(id,organization_id,key,name) values(${literal(role)},${literal(org)},'universal_branch_fixture','Branch fixture');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.view';
    insert into public.organization_memberships(id,organization_id,user_id,branch_id,status) values(${literal(member)},${literal(org)},${literal(branchReader)},${literal(branch)},'active');
    insert into public.membership_roles(organization_id,membership_id,role_id,branch_id) values(${literal(org)},${literal(member)},${literal(role)},${literal(branch)});
    insert into public.membership_roles(organization_id,membership_id,role_id,branch_id) select ${literal(org)},id,${literal(role)},${literal(branch)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(owner)};`);
  expectError(snapshotCall, '42501', { actor: branchReader });
  assert.ok(
    authority().context.grants.some(
      (grant) =>
        grant.permission === 'lead.view' &&
        grant.scope.kind === 'branch' &&
        grant.scope.branchId === branch,
    ),
  );
  expectError(snapshotCall, '42501', {
    before: `update public.organization_memberships set status='revoked' where organization_id=${literal(org)} and user_id=${literal(owner)};`,
  });
  expectError(snapshotCall, '42501', {
    before: `update public.profiles set status='suspended' where id=${literal(owner)};`,
  });
  expectError(snapshotCall, '42501', {
    before: `insert into public.organization_entitlements(organization_id,module_id,enabled,source,valid_from,valid_until) select ${literal(org)},id,false,'promotion',now()-interval '1 minute',now()+interval '1 hour' from public.modules where key='crm' on conflict(organization_id,module_id,source) do update set enabled=false,valid_from=excluded.valid_from,valid_until=excluded.valid_until;`,
  });
  console.log(
    'PASS: branch grants remain scoped; revoked identity, membership and entitlement denied',
  );

  const transitionId = randomUUID();
  run(
    `insert into public.organization_entitlements(id,organization_id,module_id,enabled,source,valid_from,valid_until) select ${literal(transitionId)},${literal(org)},id,false,'promotion',now()+interval '30 seconds',now()+interval '1 hour' from public.modules where key='crm' on conflict(organization_id,module_id,source) do update set id=excluded.id,enabled=false,valid_from=excluded.valid_from,valid_until=excluded.valid_until;`,
  );
  const limited = authority();
  assert.equal(limited.expiresAt, limited.nextEntitlementTransitionAt);
  assert.ok(
    Date.parse(limited.expiresAt) - Date.parse(limited.observedAt) <= 30000,
  );
  run(
    `delete from public.organization_entitlements where id=${literal(transitionId)}`,
  );
  const beforePolicy = authority();
  run(
    `update private.universal_staging_read_scopes set lease_seconds=600 where organization_id=${literal(org)}`,
  );
  const afterPolicy = authority();
  assert.notEqual(beforePolicy.epochs.staging, afterPolicy.epochs.staging);
  assert.notEqual(beforePolicy.fingerprint, afterPolicy.fingerprint);
  assert.ok(
    Date.parse(afterPolicy.expiresAt) - Date.parse(afterPolicy.observedAt) <=
      600000,
  );
  expectError(snapshotCall, '42501', {
    before: `update private.universal_staging_read_scopes set enabled=false where organization_id=${literal(org)};`,
  });
  expectError(snapshotCall, '42501', {
    before: `update private.universal_staging_read_scopes set reviewed_until=now()-interval '1 second' where organization_id=${literal(org)};`,
  });
  console.log(
    'PASS: scheduled entitlement transition, staging expiry and policy generation cap authority',
  );

  const existingId = first.snapshot.records[0].id;
  expectError(snapshotCall, '40001', {
    before: `update public.leads set name='Pending fixture' where id=${literal(existingId)};`,
  });
  expectError(snapshotCall, '55000', {
    before: `delete from private.mobile_domain_feed_scopes where organization_id=${literal(org)} and domain='lead';`,
  });
  expectError(snapshotCall, '55000', {
    before: `delete from private.mobile_project_feed_scopes where scope_key='tenant:'||${literal(org)};`,
  });
  const largeCursor = JSON.parse(
    run(
      `begin;update private.mobile_domain_feed_scopes set revision=9007199254740993 where organization_id=${literal(org)} and domain='lead';set local request.jwt.claim.sub=${literal(owner)};set local role authenticated;${snapshotCall};rollback;`,
    ),
  );
  assert.equal(largeCursor.snapshot.cursor.revision, '9007199254740993');
  console.log(
    'PASS: missing/uncommitted proof fails closed; revisions above JS safe integer remain decimal strings',
  );

  // Force the SELECT of canonical rows to pause AFTER the function has read
  // its authority/head. A committed writer then changes the row and feed. A
  // VOLATILE/multi-snapshot implementation would return an old head/new body.
  const beforeRace = snapshot();
  run(`create function private.universal_lead_test_barrier() returns boolean language plpgsql stable security definer set search_path='' as $$begin perform pg_advisory_xact_lock(732111,48251);return true;end$$;
    revoke all on function private.universal_lead_test_barrier() from public,anon;
    grant execute on function private.universal_lead_test_barrier() to authenticated;
    create policy universal_lead_test_barrier on public.leads as restrictive for select to authenticated using(private.universal_lead_test_barrier());`);
  const holder = spawn(bin, args(), { stdio: ['pipe', 'pipe', 'pipe'] });
  let holderOutput = '';
  let holderError = '';
  holder.stdout.on('data', (part) => {
    holderOutput += part;
  });
  holder.stderr.on('data', (part) => {
    holderError += part;
  });
  const holderDone = new Promise((resolve, reject) => {
    holder.once('error', reject);
    holder.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(holderError)),
    );
  });
  let reader;
  try {
    holder.stdin.write(
      "begin;select pg_advisory_xact_lock(732111,48251);select 'locked';\n",
    );
    await waitFor(
      () => holderOutput.includes('locked'),
      'snapshot barrier holder',
    );
    const appName = 'universal_lead_reader_' + randomUUID();
    reader = processSql(auth(snapshotCall), appName);
    await waitFor(
      () =>
        run(
          `select exists(select 1 from pg_stat_activity where application_name=${literal(appName)} and wait_event_type='Lock' and wait_event='advisory')`,
        ) === 't',
      'snapshot read lock',
    );
    run(
      `update public.leads set name='Committed concurrent fixture',version=version+1 where id=${literal(existingId)}`,
    );
    holder.stdin.end('commit;\n');
    const duringRace = JSON.parse(await reader.done);
    await holderDone;
    assert.deepEqual(duringRace.snapshot.cursor, beforeRace.snapshot.cursor);
    assert.deepEqual(duringRace.snapshot.records, beforeRace.snapshot.records);
    assert.equal(
      duringRace.authority.fingerprint,
      beforeRace.authority.fingerprint,
    );
  } finally {
    if (holder.exitCode === null) {
      holder.stdin.end('rollback;\n');
      await holderDone;
    }
    if (reader && reader.child.exitCode === null) reader.child.kill('SIGTERM');
    run(
      'drop policy universal_lead_test_barrier on public.leads;drop function private.universal_lead_test_barrier()',
    );
  }
  const afterRace = snapshot();
  assert.ok(
    BigInt(afterRace.snapshot.cursor.revision) >
      BigInt(beforeRace.snapshot.cursor.revision),
  );
  assert.equal(
    afterRace.snapshot.records.find((row) => row.id === existingId).name,
    'Committed concurrent fixture',
  );
  assert.notEqual(
    afterRace.authority.fingerprint,
    beforeRace.authority.fingerprint,
  );
  console.log(
    'PASS: real competing writer proves authority, committed cursor and all body reads share one MVCC snapshot',
  );

  const source = first.snapshot.records[0];
  run(
    `insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id) select gen_random_uuid(),${literal(org)},'UV3-ROW-'||n,'Bound fixture','1000000000',${literal(source.source_id)},${literal(source.stage_id)} from generate_series(1,5001) n`,
  );
  expectError(snapshotCall, '54000');
  run(
    `delete from public.leads where organization_id=${literal(org)} and lead_number like 'UV3-ROW-%'`,
  );
  run(
    `insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id,notes) select gen_random_uuid(),${literal(org)},'UV3-BYTE-'||n,'Bound fixture','1000000000',${literal(source.source_id)},${literal(source.stage_id)},repeat('😀',10000) from generate_series(1,60) n`,
  );
  expectError(snapshotCall, '54000');
  run(
    `delete from public.leads where organization_id=${literal(org)} and lead_number like 'UV3-BYTE-%'`,
  );
  // lead_number has no canonical length constraint; a compressible indexed
  // value can exceed the projection's row budget while the whole set is small.
  const oversizedId = randomUUID();
  run(
    `insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id) values(${literal(oversizedId)},${literal(org)},'UV3-SINGLE-'||repeat('Z',70000),'Bound fixture','1000000000',${literal(source.source_id)},${literal(source.stage_id)})`,
  );
  expectError(snapshotCall, '54000');
  run(`delete from public.leads where id=${literal(oversizedId)}`);
  assert.ok(snapshot().snapshot.recordCount < 5000);
  console.log(
    'PASS: row-count, single-row and UTF-8 aggregate byte overflow reject the whole snapshot without truncation',
  );

  const beforeTruncate = snapshot();
  run('truncate public.leads cascade');
  const afterTruncate = snapshot();
  assert.equal(afterTruncate.snapshot.recordCount, 0);
  assert.deepEqual(afterTruncate.snapshot.records, []);
  assert.notEqual(
    afterTruncate.snapshot.cursor.generation,
    beforeTruncate.snapshot.cursor.generation,
  );
  assert.ok(
    Number(
      run(
        `select count(*) from private.mobile_domain_feed_heads where organization_id=${literal(org)} and domain='lead'`,
      ),
    ) > 0,
    'stale metadata heads are deliberately not treated as live snapshot bodies',
  );
  console.log(
    'PASS: authoritative empty snapshot survives truncate while old metadata heads remain',
  );
} finally {
  run('drop database "' + database + '" with (force)', base);
}
