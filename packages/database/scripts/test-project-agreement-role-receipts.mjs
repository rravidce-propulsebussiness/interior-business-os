import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'agreement_role_receipts_' + randomUUID().replaceAll('-', '');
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
const staff = '77777777-7777-4777-8777-777777777777';
const auth = (sql, actor = owner) =>
  "begin isolation level read committed;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
  literal(actor) +
  ';set local role authenticated;' +
  sql +
  ';commit;';
const expectError = (sql, code, asAnon = false) => {
  const prefix = asAnon
    ? "begin;set local statement_timeout='30s';set local role anon;"
    : "begin;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
      literal(owner) +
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

  const flowFixture = readFileSync(
    file('tests/single-project-flow.sql'),
    'utf8',
  );
  const setupEnd = flowFixture.indexOf(
    '-- 5. Marking and excavation with engineer measurements.',
  );
  assert.ok(setupEnd > 0, 'single-project-flow.sql boundary missing');
  run(flowFixture.slice(0, setupEnd) + '\nreset role;\ncommit;\n');

  const projectId = run(
    `select id from public.projects where organization_id=${literal(org)} and code='demo-3bhk'`,
  );
  const contractId = run(
    `select id from public.contracts where organization_id=${literal(org)} and project_id=${literal(projectId)} limit 1`,
  );

  // Feed dependencies and reset targets include both new tables.
  assert.equal(
    run(
      "select count(*) from private.mobile_project_feed_dependencies where relation in ('private.project_agreement_receipts'::regclass,'private.project_role_receipts'::regclass)",
    ),
    '2',
  );
  assert.equal(
    run(
      "select array['private.project_agreement_receipts'::regclass,'private.project_role_receipts'::regclass] <@ private.test_reset_targets()",
    ),
    't',
  );
  expectError('select * from private.project_agreement_receipts', '42501');
  expectError('select * from private.project_role_receipts', '42501');
  expectError(
    `select public.project_agreement_commit(${literal(org)},${literal(projectId)},${literal(contractId)},'owner_exception','{}'::jsonb,${literal(randomUUID())})`,
    '42501',
    true,
  );
  expectError(
    `select public.project_role_commit(${literal(org)},${literal(projectId)},'role_assign','{}'::jsonb,${literal(randomUUID())})`,
    '42501',
    true,
  );
  console.log('PASS: security, feed dependencies and reset targets verified');

  // Agreement owner_exception: absent read -> commit -> exact retry (1 event) -> conflict -> immutability.
  const agrSub = randomUUID();
  const agrInput = {
    reason:
      'Authorized offline site mobilization exception verified with owner signature on file.',
    reference: 'OWNER-EXC-2026-001',
  };
  const beforeEvents = Number(
    run(
      `select count(*) from private.project_agreement_events where contract_id=${literal(contractId)}`,
    ),
  );
  assert.equal(
    run(
      auth(
        `select coalesce(public.project_agreement_receipt_read(${literal(org)},${literal(projectId)},${literal(contractId)},'owner_exception',${jsonLiteral(agrInput)},${literal(agrSub)})::text,'null')`,
      ),
    ),
    'null',
  );
  const agrReceipt = JSON.parse(
    run(
      auth(
        `select public.project_agreement_commit(${literal(org)},${literal(projectId)},${literal(contractId)},'owner_exception',${jsonLiteral(agrInput)},${literal(agrSub)})`,
      ),
    ),
  );
  assert.equal(agrReceipt.action, 'owner_exception');
  assert.equal(agrReceipt.contract_id, contractId);
  assert.ok(agrReceipt.event_id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_agreement_commit(${literal(org)},${literal(projectId)},${literal(contractId)},'owner_exception',${jsonLiteral(agrInput)},${literal(agrSub)})`,
        ),
      ),
    ),
    agrReceipt,
  );
  assert.equal(
    Number(
      run(
        `select count(*) from private.project_agreement_events where contract_id=${literal(contractId)}`,
      ),
    ),
    beforeEvents + 1,
  );
  expectError(
    `select public.project_agreement_commit(${literal(org)},${literal(projectId)},${literal(contractId)},'owner_exception',${jsonLiteral({ ...agrInput, reference: 'OTHER-REF' })},${literal(agrSub)})`,
    '40001',
  );
  const tamper = spawnSync(bin, args(connection), {
    input: `begin;update private.project_agreement_receipts set receipt='{}'::jsonb where submission_id=${literal(agrSub)};rollback;`,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.notEqual(tamper.status, 0);
  assert.match(tamper.stderr, /ERROR:\s+23514:/);
  console.log(
    'PASS: agreement commit, exact retry, conflict check and immutability',
  );

  // Project role_assign & role_deactivate: commit -> exact retry -> read -> conflict.
  const assignSub = randomUUID();
  const assignInput = { user_id: staff, role: 'supervisor' };
  const assignReceipt = JSON.parse(
    run(
      auth(
        `select public.project_role_commit(${literal(org)},${literal(projectId)},'role_assign',${jsonLiteral(assignInput)},${literal(assignSub)})`,
      ),
    ),
  );
  assert.equal(assignReceipt.action, 'role_assign');
  assert.ok(assignReceipt.id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_role_commit(${literal(org)},${literal(projectId)},'role_assign',${jsonLiteral(assignInput)},${literal(assignSub)})`,
        ),
      ),
    ),
    assignReceipt,
  );
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_role_receipt_read(${literal(org)},${literal(projectId)},'role_assign',${jsonLiteral(assignInput)},${literal(assignSub)})`,
        ),
      ),
    ),
    assignReceipt,
  );
  const version = Number(
    run(
      `select version from private.construction_project_roles where id=${literal(assignReceipt.id)}`,
    ),
  );
  const deactSub = randomUUID();
  const deactInput = { id: assignReceipt.id, version };
  const deactReceipt = JSON.parse(
    run(
      auth(
        `select public.project_role_commit(${literal(org)},${literal(projectId)},'role_deactivate',${jsonLiteral(deactInput)},${literal(deactSub)})`,
      ),
    ),
  );
  assert.equal(deactReceipt.action, 'role_deactivate');
  assert.equal(deactReceipt.id, assignReceipt.id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_role_commit(${literal(org)},${literal(projectId)},'role_deactivate',${jsonLiteral(deactInput)},${literal(deactSub)})`,
        ),
      ),
    ),
    deactReceipt,
  );
  console.log('PASS: project role_assign and role_deactivate exact retries');
  console.log('Agreement & project role receipt contract passed.');
} finally {
  run(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname=${literal(database)} and pid<>pg_backend_pid()`,
    base,
  );
  run('drop database if exists "' + database + '"', base);
}
