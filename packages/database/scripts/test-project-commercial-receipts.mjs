import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database =
  'project_commercial_receipts_' + randomUUID().replaceAll('-', '');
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
  const customerId = run(
    `select customer_id from public.projects where organization_id=${literal(org)} and id=${literal(projectId)}`,
  );

  assert.equal(
    run(
      "select count(*) from private.mobile_project_feed_dependencies where relation='private.project_commercial_receipts'::regclass",
    ),
    '1',
  );
  assert.equal(
    run(
      "select 'private.project_commercial_receipts'::regclass = any(private.test_reset_targets())",
    ),
    't',
  );
  expectError('select * from private.project_commercial_receipts', '42501');
  expectError(
    `select public.project_commercial_commit(${literal(org)},${literal(projectId)},'advance_waive','{}'::jsonb,${literal(randomUUID())})`,
    '42501',
    true,
  );
  console.log('PASS: RLS, anon denial, feed dependency and reset target');

  // Test advance_waive commit -> exact retry -> read -> conflict -> immutability.
  const waiveSub = randomUUID();
  const waiveInput = {
    reason: 'Advance received offline via verified cash handover.',
  };
  assert.equal(
    run(
      auth(
        `select coalesce(public.project_commercial_receipt_read(${literal(org)},${literal(projectId)},'advance_waive',${jsonLiteral(waiveInput)},${literal(waiveSub)})::text,'null')`,
      ),
    ),
    'null',
  );
  const waiveReceipt = JSON.parse(
    run(
      auth(
        `select public.project_commercial_commit(${literal(org)},${literal(projectId)},'advance_waive',${jsonLiteral(waiveInput)},${literal(waiveSub)})`,
      ),
    ),
  );
  assert.equal(waiveReceipt.action, 'advance_waive');
  assert.ok(waiveReceipt.contract_id);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_commercial_commit(${literal(org)},${literal(projectId)},'advance_waive',${jsonLiteral(waiveInput)},${literal(waiveSub)})`,
        ),
      ),
    ),
    waiveReceipt,
  );
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_commercial_receipt_read(${literal(org)},${literal(projectId)},'advance_waive',${jsonLiteral(waiveInput)},${literal(waiveSub)})`,
        ),
      ),
    ),
    waiveReceipt,
  );
  expectError(
    `select public.project_commercial_commit(${literal(org)},${literal(projectId)},'advance_waive',${jsonLiteral({ reason: 'Different waiver reason text.' })},${literal(waiveSub)})`,
    '40001',
  );
  const tamper = spawnSync(bin, args(connection), {
    input: `begin;update private.project_commercial_receipts set receipt='{}'::jsonb where submission_id=${literal(waiveSub)};rollback;`,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.notEqual(tamper.status, 0);
  assert.match(tamper.stderr, /ERROR:\s+23514:/);
  console.log(
    'PASS: advance_waive commit, exact retry, conflict and immutability',
  );

  // Test quote_link commit -> exact retry -> read.
  const leadNumber = 'LD-COMM-' + randomUUID().slice(0, 6);
  const leadId = run(`
    insert into public.leads(organization_id,lead_number,name,phone,source_id,stage_id,created_by)
    select ${literal(org)},${literal(leadNumber)},'Commercial Receipt Lead','+919900000001',l.source_id,l.stage_id,${literal(owner)}
      from public.leads l where l.organization_id=${literal(org)} limit 1
    returning id;
  `);
  const quoteId = run(`
    insert into public.quotations(organization_id,customer_id,project_id,quotation_number,created_by)
    values(${literal(org)},${literal(customerId)},${literal(projectId)},'Q-COMM-TEST-${leadId.slice(0, 6)}',${literal(owner)})
    returning id;
  `);
  const linkSub = randomUUID();
  const linkInput = {
    lead_id: leadId,
    quotation_id: quoteId,
    source_project_id: projectId,
  };
  const linkReceipt = JSON.parse(
    run(
      auth(
        `select public.project_commercial_commit(${literal(org)},${literal(projectId)},'quote_link',${jsonLiteral(linkInput)},${literal(linkSub)})`,
      ),
    ),
  );
  assert.deepEqual(linkReceipt, { action: 'quote_link', ...linkInput });
  assert.deepEqual(
    JSON.parse(
      run(
        auth(
          `select public.project_commercial_commit(${literal(org)},${literal(projectId)},'quote_link',${jsonLiteral(linkInput)},${literal(linkSub)})`,
        ),
      ),
    ),
    linkReceipt,
  );
  console.log('PASS: quote_link commit and exact retry');
  console.log('Project commercial receipt contract passed.');
} finally {
  run(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname=${literal(database)} and pid<>pg_backend_pid()`,
    base,
  );
  run('drop database if exists "' + database + '"', base);
}
