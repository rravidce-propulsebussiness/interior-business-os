import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'marketplace_request_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'market_' + randomUUID();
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
    ['packages/database/scripts/generate-types.mjs', '--check'],
    {
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, TEST_DATABASE_URL: connection },
    },
  );
  assert.equal(types.error, undefined);
  assert.equal(types.status, 0, types.stderr);
  passed(
    verifyCanonical
      ? 'full canonical database assertions and marketplace RPC types match'
      : 'marketplace RPC generated types match the applied schema',
  );
  run(
    setup +
      '\nreset role;\n' +
      readFileSync(
        file('tests/project-marketplace-request-fixture.sql'),
        'utf8',
      ) +
      '\ncommit;\n',
  );
  const project = run(
    'select id from public.projects where organization_id=' +
      literal(org) +
      " and code='demo-3bhk'",
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  run(
    readFileSync(
      file('tests/project-marketplace-request-receipts.sql'),
      'utf8',
    ),
  );
  const sellerOrg = '12121212-1212-4212-8212-121212121212';
  const supplier = '13131313-1313-4313-8313-131313131313';
  const context = () =>
    JSON.parse(
      run(
        auth(
          'select public.project_marketplace_request_context(' +
            [org, project].map(literal).join(',') +
            ')',
        ),
      ),
    );
  const source = (id) => {
    const current = context();
    assert.equal(current.complete, true);
    assert.equal(current.can_submit, true);
    const target = current.sources.find((row) => row.materialId === id);
    const offer = current.offers.find((row) => row.sku === 'RETAINED-CEMENT');
    assert.ok(target);
    assert.ok(offer);
    return { target, offer };
  };
  const send = (input, key, lookup = false) =>
    'select public.project_marketplace_request_' +
    (lookup ? 'receipt_read' : 'commit') +
    '(' +
    [
      literal(org),
      literal(project),
      literal(JSON.stringify(input.target)) + '::jsonb',
      literal(JSON.stringify(input.offer)) + '::jsonb',
      literal(key),
    ].join(',') +
    ')';
  const snapshot = () =>
    JSON.parse(
      run(
        "select jsonb_build_object('orders',(select count(*) from private.marketplace_orders)," +
          "'receipts',(select count(*) from private.project_marketplace_request_receipts),'audits',(select count(*) from public.audit_logs where action='marketplace.order.requested')," +
          "'events',(select count(*) from private.site_events where action='material.marketplace_requested'))",
      ),
    );
  const material = () => {
    const name = 'Market race ' + randomUUID();
    run(
      auth(
        'select public.project_site_command(' +
          [
            literal(org),
            literal(project),
            "'material_add'",
            literal(
              JSON.stringify({
                item: name,
                quantity: 12.345,
                unit: 'bags',
                notes: '',
              }),
            ) + '::jsonb',
          ].join(',') +
          ')',
      ),
    );
    const id = run(
      'select id from private.site_material_needs where organization_id=' +
        literal(org) +
        ' and project_id=' +
        literal(project) +
        ' and item=' +
        literal(name),
    );
    assert.match(id, /^[0-9a-f-]{36}$/);
    run(
      auth(
        'select public.project_site_command(' +
          [
            literal(org),
            literal(project),
            "'material_update'",
            literal(
              JSON.stringify({
                id,
                status: 'approved',
                source: 'undecided',
                vendor_reference: '',
              }),
            ) + '::jsonb',
          ].join(',') +
          ')',
      ),
    );
    return id;
  };
  const productEdit = (price) => {
    const product = JSON.parse(
      run(
        "select jsonb_build_object('id',id,'industryId',industry_id,'sku',sku,'name',name,'category',category,'unit',unit,'price',price,'minQuantity',minimum_quantity,'currency',currency,'status',status) from private.marketplace_products where sku='RETAINED-CEMENT'",
      ),
    );
    product.price = price;
    return (
      'select public.marketplace_product_save(' +
      literal(sellerOrg) +
      ',' +
      literal(JSON.stringify(product)) +
      '::jsonb)'
    );
  };
  const outputReceipt = (result) =>
    JSON.parse(
      result.output.split(/\r?\n/).find((line) => line.startsWith('{')),
    );

  // While the first transaction owns an uncommitted receipt, read-only recovery
  // observes unknown without waiting for it and never creates another order.
  const first = source(material());
  const key = randomUUID();
  const before = snapshot();
  const holder = session(
    send(first, key),
    'equal supplier request holder',
    owner,
    true,
  );
  await holder.ready();
  const began = Date.now();
  assert.equal(run(auth(send(first, key, true))), '');
  assert.ok(Date.now() - began < 3000);
  assert.deepEqual(snapshot(), before);
  passed(
    'in-flight supplier receipt lookup is nonblocking unknown and creates nothing',
  );
  const same = session(send(first, key), 'equal supplier request waiter');
  await waiting(same, holder);
  holder.finish('commit');
  const [firstResult, sameResult] = await Promise.all([holder.done, same.done]);
  assert.equal(firstResult.code, 0, firstResult.error);
  assert.equal(sameResult.code, 0, sameResult.error);
  const receipt = outputReceipt(firstResult);
  assert.deepEqual(outputReceipt(sameResult), receipt);
  assert.deepEqual(
    snapshot(),
    Object.fromEntries(
      Object.entries(before).map(([name, count]) => [name, count + 1]),
    ),
  );
  passed(
    'equal concurrent supplier submissions create one canonical order and original receipt',
  );

  // Seller rejection changes the canonical material source, not the durable
  // meaning of an already acknowledged submission UUID.
  run(
    auth(
      'select public.marketplace_order_decide(' +
        [sellerOrg, receipt.order_id, 'reject'].map(literal).join(',') +
        ')',
      supplier,
    ),
  );
  const rejected = snapshot();
  assert.deepEqual(JSON.parse(run(auth(send(first, key)))), receipt);
  assert.deepEqual(JSON.parse(run(auth(send(first, key, true)))), receipt);
  assert.deepEqual(snapshot(), rejected);
  passed(
    'later seller rejection recovers the immutable original request without a new order',
  );

  const retrySource = source(material());
  const rollbackKey = randomUUID();
  const rollbackBefore = snapshot();
  const rollbackHolder = session(
    send(retrySource, rollbackKey),
    'rolled back supplier holder',
    owner,
    true,
  );
  await rollbackHolder.ready();
  const rollbackWaiter = session(
    send(retrySource, rollbackKey),
    'rolled back supplier waiter',
  );
  await waiting(rollbackWaiter, rollbackHolder);
  rollbackHolder.finish('rollback');
  const [rolledBack, retried] = await Promise.all([
    rollbackHolder.done,
    rollbackWaiter.done,
  ]);
  assert.equal(rolledBack.code, 0, rolledBack.error);
  assert.equal(retried.code, 0, retried.error);
  assert.deepEqual(
    snapshot(),
    Object.fromEntries(
      Object.entries(rollbackBefore).map(([name, count]) => [name, count + 1]),
    ),
  );
  passed(
    'rolled back supplier request leaves no receipt or epoch gap and one waiting request saves',
  );

  const conflictSource = source(material());
  const conflictKey = randomUUID();
  const conflictBefore = snapshot();
  const conflictHolder = session(
    send(conflictSource, conflictKey),
    'original supplier input holder',
    owner,
    true,
  );
  await conflictHolder.ready();
  const changed = {
    target: conflictSource.target,
    offer: { ...conflictSource.offer, price: '300.00' },
  };
  const conflictWaiter = session(
    send(changed, conflictKey),
    'changed supplier input waiter',
  );
  await waiting(conflictWaiter, conflictHolder);
  conflictHolder.finish('commit');
  const [conflictSaved, conflictRejected] = await Promise.all([
    conflictHolder.done,
    conflictWaiter.done,
  ]);
  assert.equal(conflictSaved.code, 0, conflictSaved.error);
  assert.notEqual(conflictRejected.code, 0);
  assert.match(conflictRejected.error, /40001/);
  assert.deepEqual(
    snapshot(),
    Object.fromEntries(
      Object.entries(conflictBefore).map(([name, count]) => [name, count + 1]),
    ),
  );
  passed(
    'concurrent changed supplier input cannot replace an original submission',
  );

  const changedSource = source(material());
  const changedBefore = snapshot();
  const editHolder = session(
    productEdit(300),
    'canonical price change holder',
    supplier,
    true,
  );
  await editHolder.ready();
  const staleWaiter = session(
    send(changedSource, randomUUID()),
    'stale offer supplier waiter',
  );
  await waiting(staleWaiter, editHolder);
  editHolder.finish('commit');
  const [priceSaved, staleDenied] = await Promise.all([
    editHolder.done,
    staleWaiter.done,
  ]);
  assert.equal(priceSaved.code, 0, priceSaved.error);
  assert.notEqual(staleDenied.code, 0);
  assert.match(staleDenied.error, /40001/);
  assert.deepEqual(snapshot(), changedBefore);
  passed(
    'committed canonical product edit rejects a waiting stale frozen offer',
  );

  const discardedSource = source(material());
  const discardedBefore = snapshot();
  const discardedHolder = session(
    productEdit(301),
    'rolled back canonical price holder',
    supplier,
    true,
  );
  await discardedHolder.ready();
  const discardedWaiter = session(
    send(discardedSource, randomUUID()),
    'rolled back canonical price waiter',
  );
  await waiting(discardedWaiter, discardedHolder);
  discardedHolder.finish('rollback');
  const [discardedEdit, acceptedWaiter] = await Promise.all([
    discardedHolder.done,
    discardedWaiter.done,
  ]);
  assert.equal(discardedEdit.code, 0, discardedEdit.error);
  assert.equal(acceptedWaiter.code, 0, acceptedWaiter.error);
  assert.deepEqual(
    snapshot(),
    Object.fromEntries(
      Object.entries(discardedBefore).map(([name, count]) => [name, count + 1]),
    ),
  );
  passed(
    'rolled back canonical product edit preserves an explicit waiting original offer',
  );

  // A post-check alone is insufficient. The canonical supplier writer must
  // remain blocked after order+receipt creation until the request commits.
  const lockSource = source(material());
  const lockKey = randomUUID();
  const requestHolder = session(
    send(lockSource, lockKey),
    'post receipt supplier lock holder',
    owner,
    true,
  );
  await requestHolder.ready();
  const productWaiter = session(
    productEdit(302),
    'post receipt canonical product waiter',
    supplier,
  );
  await waiting(productWaiter, requestHolder);
  requestHolder.finish('commit');
  const [lockedSaved, productChanged] = await Promise.all([
    requestHolder.done,
    productWaiter.done,
  ]);
  assert.equal(lockedSaved.code, 0, lockedSaved.error);
  assert.equal(productChanged.code, 0, productChanged.error);
  const lockedReceipt = outputReceipt(lockedSaved);
  assert.equal(lockedReceipt.offer.price, '300.00');
  assert.deepEqual(
    JSON.parse(run(auth(send(lockSource, lockKey, true)))),
    lockedReceipt,
  );
  passed(
    'canonical seller product writer waits beyond receipt creation until request commit',
  );

  const outsideSource = source(material());
  const outsideBefore = snapshot();
  const outsideCommand =
    'select public.project_material_delivery_command(' +
    [
      literal(org),
      literal(project),
      literal(outsideSource.target.materialId),
      "'place_outside_order'",
      "'Real outside supplier PO'",
      // Keep the race independent of the database session's UTC date.
      "(now() at time zone 'Asia/Kolkata')::date + 1",
      "'anytime'",
    ].join(',') +
    ')';
  const outsideHolder = session(
    outsideCommand,
    'canonical outside purchase holder',
    owner,
    true,
  );
  await outsideHolder.ready();
  const materialWaiter = session(
    send(outsideSource, randomUUID()),
    'stale demand supplier waiter',
  );
  await waiting(materialWaiter, outsideHolder);
  outsideHolder.finish('commit');
  const [outsideSaved, demandDenied] = await Promise.all([
    outsideHolder.done,
    materialWaiter.done,
  ]);
  assert.equal(outsideSaved.code, 0, outsideSaved.error);
  assert.notEqual(demandDenied.code, 0);
  assert.match(demandDenied.error, /40001/);
  assert.deepEqual(snapshot(), outsideBefore);
  passed(
    'canonical outside purchase blocks a stale supplier request for the same material',
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^marketplace_request_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
