import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'team_admin_receipts_' + randomUUID().replaceAll('-', '');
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
const auth = (sql, actor) =>
  "begin isolation level read committed;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
  literal(actor) +
  ';set local role authenticated;' +
  sql +
  ';commit;';
const expectError = (sql, code, actor, asAnon = false) => {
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

  const owner = '11111111-1111-4111-8111-111111111111';
  const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const employee = randomUUID();
  const outsider = randomUUID();
  const tag = employee.slice(0, 8);
  run(`
    insert into auth.users(id, email) values
      (${literal(employee)}, ${literal('team-employee-' + tag + '@example.test')}),
      (${literal(outsider)}, ${literal('team-outsider-' + tag + '@example.test')});
    insert into public.profiles(id, full_name, status) values
      (${literal(employee)}, 'Employee', 'active'),
      (${literal(outsider)}, 'Outsider', 'active')
    on conflict(id) do nothing;
  `);
  const ownerMembership = run(
    `select id from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(owner)}`,
  );

  // Security & reset target checks.
  assert.equal(
    run(
      "select 'private.team_admin_receipts'::regclass = any(private.test_reset_targets())",
    ),
    't',
  );
  expectError('select * from private.team_admin_receipts', '42501', owner);
  expectError(
    `select public.team_admin_commit(${literal(org)},'save_role','{}'::jsonb,${literal(randomUUID())})`,
    '42501',
    owner,
    true,
  );
  expectError(
    `select public.team_admin_commit(${literal(org)},'set_membership_status',${jsonLiteral({ membership_id: ownerMembership, status: 'suspended' })},${literal(randomUUID())})`,
    '42501',
    owner,
  );
  expectError(
    `select public.team_admin_commit(${literal(org)},'save_role',${jsonLiteral({ key: 'viewer_x', name: 'Viewer X', permissions: ['lead.view'] })},${literal(randomUUID())})`,
    '42501',
    outsider,
  );
  console.log('PASS: RLS, anon denial, outsider denial and owner protection');

  // save_role commit -> exact retry -> read -> conflict -> immutability.
  const roleSub = randomUUID();
  const roleInput = {
    key: 'site_coord',
    name: 'Site Coordinator',
    permissions: ['project.view'],
  };
  assert.equal(
    run(
      auth(
        `select coalesce(public.team_admin_receipt_read(${literal(org)},'save_role',${jsonLiteral(roleInput)},${literal(roleSub)})::text,'null')`,
        owner,
      ),
    ),
    'null',
  );
  const roleReceipt = JSON.parse(
    run(
      auth(
        `select public.team_admin_commit(${literal(org)},'save_role',${jsonLiteral(roleInput)},${literal(roleSub)})`,
        owner,
      ),
    ),
  );
  assert.equal(roleReceipt.action, 'save_role');
  assert.ok(roleReceipt.id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.team_admin_commit(${literal(org)},'save_role',${jsonLiteral(roleInput)},${literal(roleSub)})`,
          owner,
        ),
      ),
    ),
    roleReceipt,
  );
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.team_admin_receipt_read(${literal(org)},'save_role',${jsonLiteral(roleInput)},${literal(roleSub)})`,
          owner,
        ),
      ),
    ),
    roleReceipt,
  );
  expectError(
    `select public.team_admin_commit(${literal(org)},'save_role',${jsonLiteral({ ...roleInput, name: 'Different' })},${literal(roleSub)})`,
    '40001',
    owner,
  );
  const tamper = spawnSync(bin, args(connection), {
    input: `begin;update private.team_admin_receipts set receipt='{}'::jsonb where submission_id=${literal(roleSub)};rollback;`,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.notEqual(tamper.status, 0);
  assert.match(tamper.stderr, /ERROR:\s+23514:/);
  console.log('PASS: save_role commit, exact retry, conflict and immutability');

  // invite_member -> exact retry -> set_member_role -> set_membership_status.
  const invSub = randomUUID();
  const invInput = { user_id: employee };
  const invReceipt = JSON.parse(
    run(
      auth(
        `select public.team_admin_commit(${literal(org)},'invite_member',${jsonLiteral(invInput)},${literal(invSub)})`,
        owner,
      ),
    ),
  );
  assert.equal(invReceipt.action, 'invite_member');
  assert.ok(invReceipt.id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.team_admin_commit(${literal(org)},'invite_member',${jsonLiteral(invInput)},${literal(invSub)})`,
          owner,
        ),
      ),
    ),
    invReceipt,
  );

  const memberRoleSub = randomUUID();
  const memberRoleInput = {
    membership_id: invReceipt.id,
    role_id: roleReceipt.id,
    remove: false,
  };
  const memberRoleReceipt = JSON.parse(
    run(
      auth(
        `select public.team_admin_commit(${literal(org)},'set_member_role',${jsonLiteral(memberRoleInput)},${literal(memberRoleSub)})`,
        owner,
      ),
    ),
  );
  assert.deepEqual(memberRoleReceipt, {
    action: 'set_member_role',
    membership_id: invReceipt.id,
    role_id: roleReceipt.id,
    remove: false,
  });
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.team_admin_commit(${literal(org)},'set_member_role',${jsonLiteral(memberRoleInput)},${literal(memberRoleSub)})`,
          owner,
        ),
      ),
    ),
    memberRoleReceipt,
  );

  const statusSub = randomUUID();
  const statusInput = { membership_id: invReceipt.id, status: 'suspended' };
  const statusReceipt = JSON.parse(
    run(
      auth(
        `select public.team_admin_commit(${literal(org)},'set_membership_status',${jsonLiteral(statusInput)},${literal(statusSub)})`,
        owner,
      ),
    ),
  );
  assert.deepEqual(statusReceipt, {
    action: 'set_membership_status',
    membership_id: invReceipt.id,
    status: 'suspended',
  });
  console.log('PASS: invite_member, set_member_role and set_membership_status');
  console.log('Team admin receipt contract passed.');
} finally {
  run(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname=${literal(database)} and pid<>pg_backend_pid()`,
    base,
  );
  run('drop database if exists "' + database + '"', base);
}
