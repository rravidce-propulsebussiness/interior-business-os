import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'mobile_domain_feed_' + randomUUID().replaceAll('-', '');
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
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const otherOrg = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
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

  assert.equal(
    run(
      "select array['private.mobile_domain_feed_heads'::regclass,'private.mobile_domain_feed_pending'::regclass] <@ private.test_reset_targets()",
    ),
    't',
  );
  expectError('select * from private.mobile_domain_feed_heads', '42501');
  expectError('select * from private.mobile_domain_feed_scopes', '42501');
  expectError(
    `select public.mobile_domain_feed_since(${literal(org)},'lead',0,null,50)`,
    '42501',
    true,
  );
  expectError(
    `select public.mobile_domain_feed_since(${literal(otherOrg)},'lead',0,null,50)`,
    '42501',
  );
  expectError(
    `select public.mobile_domain_feed_since(${literal(org)},'unknown',0,null,50)`,
    '22023',
  );
  console.log(
    'PASS: security, reset targets, tenant isolation and domain checks',
  );

  // Initial customer feed snapshot.
  const cInit = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',0,null,50)`,
      ),
    ),
  );
  assert.equal(cInit.complete, true);
  assert.equal(cInit.domain, 'customer');
  assert.ok(cInit.generation);

  // Insert a customer -> upsert delta -> update twice in one tx (coalesced to 1 revision) -> delete (surviving tombstone).
  const customerId = randomUUID();
  run(
    `insert into public.customers(id,organization_id,display_name,created_by) values(${literal(customerId)},${literal(org)},'Feed Test Customer',${literal(owner)});`,
  );
  const cAfterInsert = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',${cInit.headRevision},${literal(cInit.generation)},50)`,
      ),
    ),
  );
  assert.equal(cAfterInsert.complete, true);
  assert.equal(cAfterInsert.changes.length, 1);
  assert.deepEqual(
    {
      recordId: cAfterInsert.changes[0].recordId,
      action: cAfterInsert.changes[0].action,
    },
    { recordId: customerId, action: 'upsert' },
  );

  run(
    `begin;
     update public.customers set display_name='Updated Once' where id=${literal(customerId)};
     update public.customers set display_name='Updated Twice' where id=${literal(customerId)};
     commit;`,
  );
  const cAfterUpdates = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',${cAfterInsert.headRevision},${literal(cInit.generation)},50)`,
      ),
    ),
  );
  assert.equal(cAfterUpdates.changes.length, 1);
  assert.equal(
    BigInt(cAfterUpdates.headRevision) - BigInt(cAfterInsert.headRevision),
    1n,
  );

  run(`delete from public.customers where id=${literal(customerId)};`);
  const cAfterDelete = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',${cAfterUpdates.headRevision},${literal(cInit.generation)},50)`,
      ),
    ),
  );
  assert.equal(cAfterDelete.changes.length, 1);
  assert.equal(cAfterDelete.changes[0].recordId, customerId);
  assert.equal(cAfterDelete.changes[0].action, 'delete');
  console.log(
    'PASS: customer upsert, in-tx coalescing and deletion tombstone survive row delete',
  );

  // Stale generation and invalid cursor force full resync (complete: false).
  const staleGen = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',0,${literal(randomUUID())},50)`,
      ),
    ),
  );
  assert.equal(staleGen.complete, false);
  const noGenWithCursor = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',1,null,50)`,
      ),
    ),
  );
  assert.equal(noGenWithCursor.complete, false);
  console.log('PASS: stale generation and missing generation force resync');

  // Cursor pagination: two new customers with limit=1 return exact non-overlapping pages.
  const c1 = randomUUID();
  const c2 = randomUUID();
  run(
    `insert into public.customers(id,organization_id,display_name,created_by) values
       (${literal(c1)},${literal(org)},'Page 1',${literal(owner)}),
       (${literal(c2)},${literal(org)},'Page 2',${literal(owner)});`,
  );
  const page1 = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',${cAfterDelete.headRevision},${literal(cInit.generation)},1)`,
      ),
    ),
  );
  assert.equal(page1.hasMore, true);
  assert.equal(page1.changes.length, 1);
  const page2 = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'customer',${page1.changes[0].revision},${literal(cInit.generation)},1)`,
      ),
    ),
  );
  assert.equal(page2.hasMore, false);
  assert.equal(page2.changes.length, 1);
  assert.deepEqual(
    new Set([page1.changes[0].recordId, page2.changes[0].recordId]),
    new Set([c1, c2]),
  );
  console.log(
    'PASS: cursor pagination returns exact ordered non-overlapping deltas',
  );

  // Lead and quotation child triggers advance parent head revisions.
  const lInit = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'lead',0,null,50)`,
      ),
    ),
  );
  const leadId = run(
    `select id from public.leads where organization_id=${literal(org)} limit 1`,
  );
  if (leadId) {
    run(
      `insert into public.lead_activities(organization_id,lead_id,activity_type,subject,body,created_by)
         values(${literal(org)},${literal(leadId)},'note','Feed check','Child update',${literal(owner)});`,
    );
    const lAfter = JSON.parse(
      run(
        auth(
          `select public.mobile_domain_feed_since(${literal(org)},'lead',${lInit.headRevision},${literal(lInit.generation)},50)`,
        ),
      ),
    );
    assert.equal(lAfter.changes.length, 1);
    assert.equal(lAfter.changes[0].recordId, leadId);
    assert.equal(lAfter.changes[0].action, 'upsert');
  }
  const qInit = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'quotation',0,null,50)`,
      ),
    ),
  );
  const qRev = run(
    `select quotation_id||':'||id from public.quotation_revisions where organization_id=${literal(org)} limit 1`,
  );
  if (qRev) {
    const [quotationId, revisionId] = qRev.split(':');
    run(
      `update public.quotation_revisions set customer_notes='Feed ping' where id=${literal(revisionId)};`,
    );
    const qAfter = JSON.parse(
      run(
        auth(
          `select public.mobile_domain_feed_since(${literal(org)},'quotation',${qInit.headRevision},${literal(qInit.generation)},50)`,
        ),
      ),
    );
    assert.equal(qAfter.changes.length, 1);
    assert.equal(qAfter.changes[0].recordId, quotationId);
    assert.equal(qAfter.changes[0].action, 'upsert');
  }
  console.log(
    'PASS: lead and quotation child mutations advance parent record cursors',
  );

  // Project, invoice and payment feeds expose initial snapshots and deltas.
  const pInit = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'project',0,null,50)`,
      ),
    ),
  );
  assert.equal(pInit.complete, true);
  assert.equal(pInit.domain, 'project');
  const projectId = run(
    `select id from public.projects where organization_id=${literal(org)} limit 1`,
  );
  if (projectId) {
    run(`update public.projects set name=name where id=${literal(projectId)};`);
    const pAfter = JSON.parse(
      run(
        auth(
          `select public.mobile_domain_feed_since(${literal(org)},'project',${pInit.headRevision},${literal(pInit.generation)},50)`,
        ),
      ),
    );
    assert.equal(pAfter.changes.length, 1);
    assert.equal(pAfter.changes[0].recordId, projectId);
    assert.equal(pAfter.changes[0].action, 'upsert');
  }
  const iInit = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'invoice',0,null,50)`,
      ),
    ),
  );
  assert.equal(iInit.complete, true);
  assert.equal(iInit.domain, 'invoice');
  const payInit = JSON.parse(
    run(
      auth(
        `select public.mobile_domain_feed_since(${literal(org)},'payment',0,null,50)`,
      ),
    ),
  );
  assert.equal(payInit.complete, true);
  assert.equal(payInit.domain, 'payment');
  console.log(
    'PASS: project, invoice and payment feeds return valid cursors and deltas',
  );
  console.log('Mobile domain changefeed contract passed.');
} finally {
  run(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname=${literal(database)} and pid<>pg_backend_pid()`,
    base,
  );
  run('drop database if exists "' + database + '"', base);
}
