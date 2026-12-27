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

const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'universal_lead_v2_' + randomUUID().replaceAll('-', '');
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
const owner = '11111111-1111-4111-8111-111111111111';
const requestId = randomUUID();
const contractDirectory = mkdtempSync(
  join(tmpdir(), 'business-os-lead-v2-contract-'),
);
const contractPath = join(contractDirectory, 'contract.mjs');
await build({
  entryPoints: ['packages/core/src/universal-lead-read-v2.ts'],
  outfile: contractPath,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
});
const contract = await import(pathToFileURL(contractPath).href);
const reader = randomUUID();
const extraOrg = randomUUID();
const auth = (sql, actor = owner, before = '') =>
  `begin;set local statement_timeout='30s';${before}set local request.jwt.claim.sub=${literal(actor)};set local role authenticated;${sql};commit;`;
const authorityCall = `select public.universal_lead_read_v2_authority(${literal(org)})`;
const snapshotCall = `select public.universal_lead_read_v2_snapshot(${literal(org)})`;
const authority = (actor = owner) =>
  contract.decodeUniversalLeadReadV2Authority(
    JSON.parse(run(auth(authorityCall, actor))),
    { userId: actor, organizationId: org },
  );
const snapshot = () =>
  contract.decodeUniversalLeadReadV2Bootstrap(
    { ...JSON.parse(run(auth(snapshotCall))), requestId },
    { version: 2, requestId, scope: { userId: owner, organizationId: org } },
  );
const expected = (value) => ({
  cursor: value.snapshot.cursor,
  authorityFingerprint: value.authority.fingerprint,
  epochs: value.authority.epochs,
});
const deltaCall = (value, limit = 100) =>
  `select public.universal_lead_read_v2_delta(${literal(org)},${literal(JSON.stringify(value))}::jsonb,${limit})`;
const delta = (value, limit = 100) =>
  contract.decodeUniversalLeadReadV2Delta(
    { ...JSON.parse(run(auth(deltaCall(value, limit)))), requestId },
    {
      version: 2,
      requestId,
      scope: { userId: owner, organizationId: org },
      expected: value,
      limit,
    },
  );
const marker = (kind, id) =>
  run(
    `select marker from private.universal_lead_read_v2_extra_epochs where kind=${literal(kind)} and identity_id=${literal(id)}`,
  );
const company = () =>
  run(
    `select jsonb_build_array(g.marker,s.source,s.version) from private.company_settings_global g,private.company_settings_sources s where g.id and s.organization_id=${literal(org)} and s.section='company'`,
  );
const pending = () =>
  Number(run('select count(*) from private.universal_lead_read_v2_pending'));
function expectError(
  sql,
  code,
  { actor = owner, before = '', anon = false } = {},
) {
  const result = spawnSync(bin, args(), {
    input: `begin;set local statement_timeout='30s';${before}set local request.jwt.claim.sub=${literal(actor)};set local role ${anon ? 'anon' : 'authenticated'};${sql};rollback;`,
    encoding: 'utf8',
    timeout: 40000,
  });
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
}
function childSql(sql, label) {
  assert.ok(
    Buffer.byteLength(label) <= 63,
    'PostgreSQL application name must not be truncated',
  );
  const child = spawn(bin, args(), {
    env: { ...process.env, PGAPPNAME: label },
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
const blocked = (label) =>
  run(
    `select exists(select 1 from pg_stat_activity where application_name=${literal(label)} and wait_event_type='Lock')`,
  ) === 't';
async function withHeldLock(lockSql, action) {
  const child = spawn(bin, args(), { stdio: ['pipe', 'pipe', 'pipe'] });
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
      code === 0 ? resolve() : reject(new Error(errors)),
    );
  });
  let released = false;
  const release = async () => {
    if (!released) {
      released = true;
      child.stdin.end('commit;\n');
    }
    await done;
  };
  try {
    child.stdin.write(
      `begin;set local statement_timeout='40s';${lockSql};select 'locked';\n`,
    );
    await waitFor(() => output.includes('locked'), 'parent lock holder');
    await action(release);
  } finally {
    await release();
  }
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
    'PASS: fresh isolated schema and repeatable seeds including both new lead migrations',
  );
  for (const signature of [
    'universal_lead_read_v2_snapshot(uuid)',
    'universal_lead_read_v2_delta(uuid,jsonb,integer)',
  ]) {
    assert.equal(
      run(
        `select provolatile::text||':'||prosecdef::text from pg_proc where oid=${literal('public.' + signature)}::regprocedure`,
      ),
      's:false',
    );
  }
  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_read_v2_authority(uuid)'::regprocedure",
    ),
    's:true',
  );
  assert.equal(
    run(
      "select count(*) from pg_constraint where conrelid in ('private.universal_lead_read_v2_extra_epochs'::regclass,'private.universal_lead_read_v2_pending'::regclass) and contype='f'",
    ),
    '0',
  );
  assert.equal(
    run(
      "select count(*) from private.mobile_project_feed_dependencies where relation in ('private.universal_lead_read_v2_extra_epochs'::regclass,'private.universal_lead_read_v2_pending'::regclass)",
    ),
    '0',
  );
  assert.equal(
    run(
      "select bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in ('private.universal_lead_read_v2_extra_epochs'::regclass,'private.universal_lead_read_v2_pending'::regclass)",
    ),
    't',
  );
  expectError(snapshotCall, '42501');
  expectError(snapshotCall, '42501', { anon: true });
  expectError(
    'select * from private.universal_lead_read_v2_extra_epochs',
    '42501',
  );
  expectError(
    `select private.universal_lead_read_v2_enqueue('actor',${literal(owner)})`,
    '42501',
  );
  run(
    `insert into private.universal_staging_read_scopes(organization_id,enabled,reviewed_until,lease_seconds) values(${literal(org)},true,now()+interval '2 days',900)`,
  );
  const same = JSON.parse(
    run(
      auth(
        `select jsonb_build_object('v1',public.universal_lead_snapshot(${literal(org)}),'v2',public.universal_lead_read_v2_snapshot(${literal(org)}))`,
      ),
    ),
  );
  assert.deepEqual(same.v2.snapshot, same.v1.snapshot);
  for (const key of [
    'scope',
    'context',
    'capabilities',
    'observedAt',
    'expiresAt',
    'nextEntitlementTransitionAt',
  ])
    assert.deepEqual(same.v2.authority[key], same.v1.authority[key]);
  assert.equal(same.v2.version, 2);
  assert.equal(same.v2.authority.issuer, 'business-os/universal-lead-read-v2');
  const role = randomUUID();
  const membership = randomUUID();
  run(`insert into auth.users(id,email) values(${literal(reader)},'read-v2-reader@example.invalid');
    insert into public.roles(id,organization_id,key,name) values(${literal(role)},${literal(org)},'read_v2_fixture','Read v2 fixture');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.view';
    insert into public.organization_memberships(id,organization_id,user_id,status) values(${literal(membership)},${literal(org)},${literal(reader)},'active');
    insert into public.membership_roles(organization_id,membership_id,role_id) values(${literal(org)},${literal(membership)},${literal(role)});
    begin;
    insert into public.organizations(id,name,slug,default_currency,country_code,created_by) values(${literal(extraOrg)},'Read v2 extra fixture','read-v2-${extraOrg}','INR','IN',${literal(owner)});
    insert into public.roles(organization_id,key,name,is_owner) values(${literal(extraOrg)},'owner','Fixture owner',true);
    insert into public.organization_memberships(organization_id,user_id,status) values(${literal(extraOrg)},${literal(owner)},'active');
    insert into public.membership_roles(organization_id,membership_id,role_id) select ${literal(extraOrg)},m.id,r.id from public.organization_memberships m,public.roles r where m.organization_id=${literal(extraOrg)} and r.organization_id=${literal(extraOrg)};
    commit;`);
  assert.ok(marker('organization', extraOrg));
  assert.ok(marker('actor', reader));
  console.log(
    'PASS: private default-off gate, RLS/invoker boundary, exact v1 bootstrap preservation and future empty-org marker',
  );

  const source = snapshot().snapshot.records[0];
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID();
  const addLead = (id, suffix, notes = '') =>
    `insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id,notes) values(${literal(id)},${literal(org)},${literal('V2-' + suffix)},'Lead read fixture','1000000000',${literal(source.source_id)},${literal(source.stage_id)},${literal(notes)})`;
  run(addLead(a, a) + ';' + addLead(b, b));
  const before = snapshot();
  const input = expected(before);
  const oldV1 = JSON.parse(
    run(auth(`select public.universal_lead_authority(${literal(org)})`)),
  ).fingerprint;
  run(
    `update public.leads set name='Changed root',version=version+1 where id=${literal(a)}`,
  );
  run(`delete from public.leads where id=${literal(b)}`);
  run(addLead(c, c));
  assert.equal(
    authority().fingerprint,
    before.authority.fingerprint,
    'ordinary lead changes must not reset v2 authority',
  );
  assert.notEqual(
    JSON.parse(
      run(auth(`select public.universal_lead_authority(${literal(org)})`)),
    ).fingerprint,
    oldV1,
    'v1 remains conservatively data-coupled',
  );
  const first = delta(input, 2);
  assert.equal(first.delta.kind, 'delta');
  assert.equal(first.delta.hasMore, true);
  assert.equal(
    first.delta.cursor.revision,
    first.delta.changes.at(-1).revision,
  );
  assert.ok(
    BigInt(first.delta.cursor.revision) < BigInt(first.delta.headRevision),
  );
  assert.equal(first.delta.changeCount, 2);
  assert.equal(
    first.delta.changes.find((item) => item.recordId === b).action,
    'delete',
  );
  const second = delta({ ...input, cursor: first.delta.cursor }, 2);
  assert.equal(second.delta.hasMore, false);
  assert.equal(second.delta.cursor.revision, second.delta.headRevision);
  const rows = new Map(before.snapshot.records.map((row) => [row.id, row]));
  for (const page of [first.delta, second.delta]) {
    for (const change of page.changes)
      if (change.action === 'delete') rows.delete(change.recordId);
    for (const row of page.records) rows.set(row.id, row);
  }
  const current = snapshot();
  assert.deepEqual(
    [...rows.values()].sort((x, y) => x.id.localeCompare(y.id)),
    current.snapshot.records,
  );
  const empty = delta(expected(current));
  assert.equal(empty.delta.changeCount, 0);
  assert.deepEqual(empty.delta.cursor, current.snapshot.cursor);
  console.log(
    'PASS: normal update/delete/insert produce bounded authoritative pages, tombstones, exact bodies and final cursor without changing v2 authority',
  );

  const actorBefore = authority();
  const otherBefore = authority(reader);
  const settingsBefore = company();
  run(
    `update auth.users set email='read-v2-owner-change@example.invalid' where id=${literal(owner)}`,
  );
  assert.notEqual(authority().fingerprint, actorBefore.fingerprint);
  assert.equal(authority(reader).fingerprint, otherBefore.fingerprint);
  assert.equal(
    company(),
    settingsBefore,
    'auth churn must not mutate retained company guards',
  );
  const profileBefore = marker('actor', owner);
  run(
    `update public.profiles set full_name='Read v2 actor fixture' where id=${literal(owner)}`,
  );
  assert.notEqual(marker('actor', owner), profileBefore);
  assert.equal(company(), settingsBefore);
  const dormant = randomUUID();
  run(
    `insert into auth.users(id,email) values(${literal(dormant)},'read-v2-dormant@example.invalid')`,
  );
  const dormantBefore = marker('actor', dormant);
  run(
    `delete from public.profiles where id=${literal(dormant)};delete from auth.users where id=${literal(dormant)}`,
  );
  assert.ok(marker('actor', dormant));
  assert.notEqual(marker('actor', dormant), dormantBefore);
  const removed = marker('actor', dormant);
  run(
    `insert into auth.users(id,email) values(${literal(dormant)},'read-v2-dormant-recreated@example.invalid')`,
  );
  assert.notEqual(marker('actor', dormant), removed);
  const stable = marker('actor', owner);
  run(
    `begin;update auth.users set email='rolled-back@example.invalid' where id=${literal(owner)};rollback`,
  );
  assert.equal(marker('actor', owner), stable);
  run(
    `begin;set constraints all immediate;update auth.users set email='immediate@example.invalid' where id=${literal(owner)};commit`,
  );
  assert.notEqual(marker('actor', owner), stable);
  const noOp = marker('actor', owner);
  run(
    `begin;set constraints all immediate;update auth.users set email=email where id=${literal(owner)};insert into auth.users(id,email) values(${literal(owner)},'ignored@example.invalid') on conflict do nothing;update auth.users set email='unused@example.invalid' where false;commit`,
  );
  assert.equal(marker('actor', owner), noOp);
  assert.equal(pending(), 0);
  expectError(authorityCall, '40001', {
    before: `update auth.users set email='own-pending@example.invalid' where id=${literal(owner)};`,
  });
  console.log(
    'PASS: actor/profile lifecycle and delete-recreate ABA are scoped; company guards unchanged; rollback/immediate/no-op paths retain no orphan pending',
  );

  const industry = randomUUID();
  run(
    `insert into public.industries(id,key,name) values(${literal(industry)},'read_v2_${industry.replaceAll('-', '')}','Read v2 fixture')`,
  );
  const orgBefore = marker('organization', org);
  const extraBefore = marker('organization', extraOrg);
  run(
    `insert into public.organization_industries(organization_id,industry_id) values(${literal(org)},${literal(industry)})`,
  );
  assert.notEqual(marker('organization', org), orgBefore);
  assert.equal(marker('organization', extraOrg), extraBefore);
  const movedFrom = marker('organization', org);
  const movedTo = marker('organization', extraOrg);
  run(
    `update public.organization_industries set organization_id=${literal(extraOrg)} where organization_id=${literal(org)} and industry_id=${literal(industry)}`,
  );
  assert.notEqual(marker('organization', org), movedFrom);
  assert.notEqual(marker('organization', extraOrg), movedTo);
  const deletedFrom = marker('organization', extraOrg);
  run(
    `delete from public.organization_industries where organization_id=${literal(extraOrg)} and industry_id=${literal(industry)}`,
  );
  assert.notEqual(marker('organization', extraOrg), deletedFrom);
  const globalId = '00000000-0000-0000-0000-000000000000';
  const catalogBefore = marker('global', globalId);
  run(
    `update public.industries set name='Changed fixture' where id=${literal(industry)}`,
  );
  assert.notEqual(marker('global', globalId), catalogBefore);
  const catalogDelete = marker('global', globalId);
  run(`delete from public.industries where id=${literal(industry)}`);
  assert.notEqual(marker('global', globalId), catalogDelete);
  for (const relation of [
    'auth.users',
    'public.profiles',
    'public.organization_industries',
    'public.industries',
  ]) {
    const old = marker('global', globalId);
    const during = run(
      `begin;truncate ${relation} cascade;set constraints all immediate;select marker from private.universal_lead_read_v2_extra_epochs where kind='global';rollback`,
    );
    assert.notEqual(during, old);
    assert.equal(marker('global', globalId), old);
  }
  assert.equal(pending(), 0);
  console.log(
    'PASS: old/new organization industry keys, catalog changes and dependency truncation preserve ABA; rollback restores markers',
  );

  for (const change of [
    `update public.organization_memberships set status='revoked' where organization_id=${literal(org)} and user_id=${literal(owner)}`,
    `update public.profiles set status='suspended' where id=${literal(owner)}`,
    `update private.universal_staging_read_scopes set enabled=false where organization_id=${literal(org)}`,
    `update private.universal_staging_read_scopes set reviewed_until=now()-interval '1 second' where organization_id=${literal(org)}`,
  ])
    expectError(snapshotCall, '42501', { before: change + ';' });
  const beforeABA = snapshot();
  const permissions = run(
    `select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.role_permissions r join public.permissions p on p.id=r.permission_id where r.organization_id=${literal(org)} and p.key='lead.view'`,
  );
  run(
    `delete from public.role_permissions where organization_id=${literal(org)} and permission_id in(select id from public.permissions where key='lead.view')`,
  );
  expectError(snapshotCall, '42501');
  run(
    `insert into public.role_permissions(organization_id,role_id,permission_id) select organization_id,role_id,permission_id from jsonb_populate_recordset(null::public.role_permissions,${literal(permissions)})`,
  );
  assert.deepEqual(authority().context, beforeABA.authority.context);
  const aba = delta(expected(beforeABA));
  assert.equal(aba.delta.kind, 'reset-required');
  assert.equal(aba.delta.reason, 'authority-changed');
  assert.ok(!('records' in aba.delta));
  const transition = randomUUID();
  run(
    `insert into public.organization_entitlements(id,organization_id,module_id,enabled,source,valid_from,valid_until) select ${literal(transition)},${literal(org)},id,false,'promotion',now()+interval '25 seconds',now()+interval '1 hour' from public.modules where key='crm' on conflict(organization_id,module_id,source) do update set id=excluded.id,enabled=false,valid_from=excluded.valid_from,valid_until=excluded.valid_until`,
  );
  const deadline = authority();
  assert.equal(deadline.expiresAt, deadline.nextEntitlementTransitionAt);
  run(
    `delete from public.organization_entitlements where id=${literal(transition)}`,
  );
  console.log(
    'PASS: revocation/expiry deny reads, permission revoke-and-restore forces reset, and future entitlement transitions cap the original lease',
  );

  const cursor = expected(snapshot());
  const reason = (input, before = '') =>
    JSON.parse(run(auth(deltaCall(input), owner, before))).delta;
  assert.equal(
    reason({ ...cursor, authorityFingerprint: '0'.repeat(64) }).reason,
    'authority-changed',
  );
  assert.equal(
    reason({
      ...cursor,
      cursor: { ...cursor.cursor, generation: randomUUID() },
    }).reason,
    'generation-changed',
  );
  assert.equal(
    reason({
      ...cursor,
      cursor: {
        ...cursor.cursor,
        revision: (BigInt(cursor.cursor.revision) + 1n).toString(),
      },
    }).reason,
    'cursor-ahead',
  );
  const retained = { ...cursor, cursor: { ...cursor.cursor, revision: '0' } };
  const retention = JSON.parse(
    run(
      `begin;update private.mobile_domain_feed_scopes set floor=revision where organization_id=${literal(org)} and domain='lead';set local request.jwt.claim.sub=${literal(owner)};set local role authenticated;${deltaCall(retained)};rollback`,
    ),
  );
  assert.equal(retention.delta.reason, 'retention-floor');
  assert.ok(!('changes' in retention.delta));
  expectError(authorityCall, '55000', {
    before: `delete from private.universal_lead_read_v2_extra_epochs where kind='actor' and identity_id=${literal(owner)};`,
  });
  const inconsistent = JSON.parse(
    run(
      `begin;update private.mobile_domain_feed_heads set action='delete' where organization_id=${literal(org)} and domain='lead' and record_id=${literal(a)};set local request.jwt.claim.sub=${literal(owner)};set local role authenticated;${deltaCall({ ...cursor, cursor: { ...cursor.cursor, revision: '0' } }, 200)};rollback`,
    ),
  );
  assert.equal(inconsistent.delta.reason, 'projection-inconsistent');
  assert.ok(!('records' in inconsistent.delta));
  for (const value of ['00', '-1', '1e2', '9223372036854775808'])
    expectError(
      deltaCall({ ...cursor, cursor: { ...cursor.cursor, revision: value } }),
      '22023',
    );
  expectError(deltaCall(cursor, 201), '22023');
  expectError(deltaCall({ ...cursor, extra: true }), '22023');
  console.log(
    'PASS: exact expected authority/generation/floor/ahead resets, missing proof denial and inconsistent metadata never invent deletion',
  );

  const largeBefore = snapshot();
  const huge = randomUUID();
  run(addLead(huge, 'single-' + 'Z'.repeat(70000)));
  expectError(deltaCall(expected(largeBefore)), '54000');
  run(`delete from public.leads where id=${literal(huge)}`);
  const bytesBefore = snapshot();
  run(
    `insert into public.leads(id,organization_id,lead_number,name,phone,source_id,stage_id,notes) select gen_random_uuid(),${literal(org)},'V2-BYTES-'||n,'Bounds','1000000000',${literal(source.source_id)},${literal(source.stage_id)},repeat('😀',10000) from generate_series(1,60) n`,
  );
  expectError(deltaCall(expected(bytesBefore)), '54000');
  run(
    `delete from public.leads where organization_id=${literal(org)} and lead_number like 'V2-BYTES-%'`,
  );
  run(
    `update private.mobile_domain_feed_scopes set revision=9007199254740993 where organization_id=${literal(org)} and domain='lead'`,
  );
  const decimal = snapshot();
  assert.equal(decimal.snapshot.cursor.revision, '9007199254740993');
  run(
    `update public.leads set notes='Decimal cursor fixture',version=version+1 where id=${literal(a)}`,
  );
  const precise = delta(expected(decimal));
  assert.equal(precise.delta.cursor.revision, '9007199254740994');
  assert.equal(precise.delta.changes[0].revision, '9007199254740994');
  console.log(
    'PASS: per-row and aggregate UTF-8 bounds reject complete pages; real changes retain bigint revisions above 2^53',
  );

  const beforeRace = snapshot();
  run(
    `update public.leads set name='Before barrier',version=version+1 where id=${literal(a)}`,
  );
  const pageBeforeRace = delta(expected(beforeRace));
  run(`create function private.universal_lead_v2_test_barrier() returns boolean language plpgsql stable security definer set search_path='' as $$begin perform pg_advisory_xact_lock(732112,48252);return true;end$$;
    revoke all on function private.universal_lead_v2_test_barrier() from public,anon;
    grant execute on function private.universal_lead_v2_test_barrier() to authenticated;
    create policy universal_lead_v2_test_barrier on public.leads as restrictive for select to authenticated using(private.universal_lead_v2_test_barrier());`);
  try {
    await withHeldLock(
      'select pg_advisory_xact_lock(732112,48252)',
      async (release) => {
        const name = 'v2_mvcc_' + randomUUID();
        const read = childSql(auth(deltaCall(expected(beforeRace))), name);
        await waitFor(() => blocked(name), 'MVCC body read');
        run(
          `update public.leads set name='Committed during body read',version=version+1 where id=${literal(a)}`,
        );
        await release();
        const observed = JSON.parse(await read.done);
        assert.deepEqual(observed.delta, pageBeforeRace.delta);
        assert.equal(
          observed.authority.fingerprint,
          pageBeforeRace.authority.fingerprint,
        );
      },
    );
  } finally {
    run(
      'drop policy universal_lead_v2_test_barrier on public.leads;drop function private.universal_lead_v2_test_barrier()',
    );
  }
  const caughtUp = delta({
    ...expected(beforeRace),
    cursor: pageBeforeRace.delta.cursor,
  });
  assert.equal(caughtUp.delta.records[0].name, 'Committed during body read');
  console.log(
    'PASS: competing committed writer proves authority/feed/count/body one-MVCC observation; following delta catches the concurrent edit',
  );

  const actorA = marker('actor', owner),
    actorB = marker('actor', reader),
    settings = company();
  await withHeldLock(
    "select 1 from private.mobile_project_feed_scopes where scope_key='global' for update",
    async (release) => {
      const firstName = 'v2_actor_a_' + randomUUID(),
        secondName = 'v2_actor_b_' + randomUUID();
      const firstWriter = childSql(
        `begin;set local statement_timeout='30s';update auth.users set email='actor-a-serial@example.invalid' where id=${literal(owner)};commit`,
        firstName,
      );
      const secondWriter = childSql(
        `begin;set local statement_timeout='30s';update auth.users set email='actor-b-serial@example.invalid' where id=${literal(reader)};commit`,
        secondName,
      );
      await waitFor(
        () => blocked(firstName) && blocked(secondName),
        'two canonical parent waiters',
      );
      assert.equal(marker('actor', owner), actorA);
      assert.equal(marker('actor', reader), actorB);
      await release();
      await Promise.all([firstWriter.done, secondWriter.done]);
    },
  );
  assert.notEqual(marker('actor', owner), actorA);
  assert.notEqual(marker('actor', reader), actorB);
  assert.equal(company(), settings);
  const firstIndustry = randomUUID(),
    secondIndustry = randomUUID();
  run(
    `insert into public.industries(id,key,name) values(${literal(firstIndustry)},'v2_lock_a_${firstIndustry.replaceAll('-', '')}','A'),(${literal(secondIndustry)},'v2_lock_b_${secondIndustry.replaceAll('-', '')}','B')`,
  );
  const tenantBefore = marker('organization', org);
  await withHeldLock(
    `select 1 from private.mobile_project_feed_scopes where scope_key='tenant:'||${literal(org)} for update`,
    async (release) => {
      const firstName = 'v2_tenant_a_' + randomUUID(),
        secondName = 'v2_tenant_b_' + randomUUID();
      const firstWriter = childSql(
        `begin;set local statement_timeout='30s';insert into public.organization_industries values(${literal(org)},${literal(firstIndustry)},now(),now());commit`,
        firstName,
      );
      const secondWriter = childSql(
        `begin;set local statement_timeout='30s';insert into public.organization_industries values(${literal(org)},${literal(secondIndustry)},now(),now());commit`,
        secondName,
      );
      await waitFor(
        () => blocked(firstName) && blocked(secondName),
        'two tenant parent waiters',
      );
      assert.equal(marker('organization', org), tenantBefore);
      await release();
      await Promise.all([firstWriter.done, secondWriter.done]);
    },
  );
  assert.notEqual(marker('organization', org), tenantBefore);
  assert.equal(pending(), 0);
  run(
    `delete from public.organization_industries where organization_id=${literal(org)} and industry_id in(${literal(firstIndustry)},${literal(secondIndustry)})`,
  );
  const mixedA = childSql(
    `begin;set local statement_timeout='30s';update auth.users set email='mixed-a@example.invalid' where id=${literal(owner)};insert into public.organization_industries values(${literal(org)},${literal(firstIndustry)},now(),now());commit`,
    'v2_mixed_a_' + randomUUID(),
  );
  const mixedB = childSql(
    `begin;set local statement_timeout='30s';insert into public.organization_industries values(${literal(org)},${literal(secondIndustry)},now(),now());update auth.users set email='mixed-b@example.invalid' where id=${literal(reader)};commit`,
    'v2_mixed_b_' + randomUUID(),
  );
  await Promise.all([mixedA.done, mixedB.done]);
  assert.equal(pending(), 0);
  console.log(
    'PASS: real actor/tenant parent-lock waiters serialize before extra markers; opposite mixed source orders commit without an independent marker lock cycle',
  );

  const generated = spawnSync(
    process.execPath,
    [
      'packages/database/scripts/generate-types.mjs',
      ...(process.env.BUSINESS_OS_GENERATE_DATABASE_TYPES === 'yes'
        ? []
        : ['--check']),
    ],
    {
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, TEST_DATABASE_URL: connection },
    },
  );
  assert.equal(generated.status, 0, generated.stderr);
  console.log(
    'PASS: generated database types match the applied read-v2 and exact lead receipt catalog',
  );
} finally {
  run('drop database "' + database + '" with (force)', base);
  rmSync(contractDirectory, { recursive: true, force: true });
}
