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
const database = 'material_transition_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'material_' + randomUUID();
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
  passed(
    verifyCanonical
      ? 'full canonical database assertions and material transition RPC types match'
      : 'material transition RPC generated types match the applied schema',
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
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  const context = (actor = owner) =>
    json(
      `select public.project_material_transition_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const source = (id, actor = owner) => {
    const c = context(actor);
    assert.equal(c.complete, true);
    const row = c.sources.find((x) => x.materialId === id);
    assert.ok(row, 'exact current material source');
    const { actions, blockers, currentValues, ...target } = row;
    return { target, actions, blockers, currentValues, policy: c.policy };
  };
  const raw = (action, extra = {}) => ({
    action,
    decision_note: '',
    reference: '',
    delivery_date: '',
    delivery_window: '',
    order_amount: '',
    received_quantity: '',
    ...extra,
  });
  const send = (t, v, key, lookup = false) =>
    `select public.project_material_transition_${lookup ? 'receipt_read' : 'commit'}(${[org, project].map(literal).join(',')},${literal(JSON.stringify(t))}::jsonb,${literal(JSON.stringify(v))}::jsonb,${literal(key)})`;
  const make = () => {
    const item = 'Material transition ' + randomUUID();
    const result = json(
      `select public.project_site_command(${[org, project, 'material_add'].map(literal).join(',')},${literal(JSON.stringify({ item, quantity: 12.345, unit: 'bags', notes: '' }))}::jsonb)`,
    );
    assert.ok(result.id);
    return result.id;
  };
  const feed = () =>
    json(
      `select public.mobile_project_workspace_feed_context(${literal(org)},${literal(project)})`,
    );
  const snapshot = () =>
    JSON.parse(
      run(
        `select jsonb_build_object('materials',(select jsonb_agg(to_jsonb(x) order by id) from private.site_material_needs x),'receipts',(select jsonb_agg(to_jsonb(x) order by submission_id) from private.project_material_transition_receipts x),'events',(select count(*) from private.site_events))`,
      ),
    );
  const rejects = (sql, code, actor = owner) => {
    const result = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.notEqual(result.status, 0, 'expected database rejection');
    assert.match(result.stderr, new RegExp(code), result.stderr);
  };
  const approved = () => {
    const id = make();
    json(send(source(id).target, raw('approve'), randomUUID()));
    return id;
  };
  const outside = (id, extra = {}) => {
    const s = source(id);
    return {
      target: s.target,
      values: raw('place_outside_order', {
        reference: '  Supplier A / order 01  ',
        delivery_date: s.policy.today,
        delivery_window: 'evening',
        ...extra,
      }),
    };
  };
  const resultOf = (output) =>
    JSON.parse(output.output.split(/\r?\n/).find((x) => x.startsWith('{')));
  const unicodeId = make(),
    unicodeTarget = source(unicodeId).target;
  const unicodeBefore = snapshot();
  for (const decision_note of ['😀😀', '😀'.repeat(1001)]) {
    const values = raw('approve', { decision_note }),
      key = randomUUID();
    assert.equal(json(send(unicodeTarget, values, key, true)), null);
    rejects(send(unicodeTarget, values, key), '22023');
    assert.deepEqual(snapshot(), unicodeBefore);
  }
  const unicodeValues = raw('approve', {
    decision_note: '\u00a0' + '😀'.repeat(1000) + '\ufeff',
  });
  const unicodeKey = randomUUID(),
    unicodeReceipt = json(send(unicodeTarget, unicodeValues, unicodeKey));
  assert.deepEqual(unicodeReceipt.values, unicodeValues);
  assert.equal(unicodeReceipt.result.decisionNote, '😀'.repeat(1000));
  assert.equal(source(unicodeId).target.decisionNote, '😀'.repeat(1000));
  assert.deepEqual(
    json(send(unicodeTarget, unicodeValues, unicodeKey, true)),
    unicodeReceipt,
  );
  const unicodeOrder = outside(unicodeId, {
    reference: '\u00a0' + '😀'.repeat(500) + '\ufeff',
  });
  const orderBefore = snapshot();
  for (const reference of ['😀😀', '😀'.repeat(501)]) {
    const values = { ...unicodeOrder.values, reference },
      key = randomUUID();
    assert.equal(json(send(unicodeOrder.target, values, key, true)), null);
    rejects(send(unicodeOrder.target, values, key), '22023');
    assert.deepEqual(snapshot(), orderBefore);
  }
  const unicodeOrderKey = randomUUID(),
    unicodeOrderReceipt = json(
      send(unicodeOrder.target, unicodeOrder.values, unicodeOrderKey),
    );
  assert.deepEqual(unicodeOrderReceipt.values, unicodeOrder.values);
  assert.equal(source(unicodeId).target.reference, '😀'.repeat(500));
  const orderAccepted = snapshot();
  assert.deepEqual(
    json(send(unicodeOrder.target, unicodeOrder.values, unicodeOrderKey, true)),
    unicodeOrderReceipt,
  );
  assert.deepEqual(
    json(send(unicodeOrder.target, unicodeOrder.values, unicodeOrderKey)),
    unicodeOrderReceipt,
  );
  assert.deepEqual(snapshot(), orderAccepted);
  passed(
    'material decisions and outside-order references use canonical code points; old short originals can look up receipts without mutation',
  );

  const first = make(),
    firstSource = source(first),
    key = randomUUID(),
    values = raw('approve', {
      decision_note: '  Verified site demand  ',
      order_amount: 'invalid unused amount',
      delivery_date: 'unfinished',
    });
  assert.deepEqual(firstSource.actions, ['approve', 'reject']);
  const before = snapshot();
  assert.equal(json(send(firstSource.target, values, key, true)), null);
  assert.deepEqual(snapshot(), before);
  passed('unknown material receipt lookup performs no reservation or mutation');
  const feedBefore = feed();
  const receipt = json(send(firstSource.target, values, key));
  const feedAfter = feed();
  assert.equal(feedAfter.complete, true);
  assert.ok(BigInt(feedAfter.revision) > BigInt(feedBefore.revision));
  passed(
    'canonical material transition invalidates the existing project change feed',
  );
  assert.equal(receipt.result.status, 'approved');
  assert.equal(receipt.result.decisionNote, 'Verified site demand');
  assert.deepEqual(receipt.values, values);
  passed(
    'approval commits the decision and reason while preserving all original raw values',
  );
  const accepted = snapshot(),
    acceptedFeed = feed();
  assert.deepEqual(json(send(firstSource.target, values, key)), receipt);
  assert.deepEqual(json(send(firstSource.target, values, key, true)), receipt);
  assert.deepEqual(snapshot(), accepted);
  assert.deepEqual(
    [feed().source, feed().revision, feed().change],
    [acceptedFeed.source, acceptedFeed.revision, acceptedFeed.change],
  );
  passed(
    'accepted material receipt retry and lookup preserve the original result without another event',
  );
  rejects(
    send(
      firstSource.target,
      { ...values, decision_note: 'Different original reason' },
      key,
    ),
    '40001',
  );
  passed('same material submission cannot replace any original raw field');
  const rejectedId = make();
  assert.equal(
    json(
      send(
        source(rejectedId).target,
        raw('reject', { decision_note: '  Wrong specification  ' }),
        randomUUID(),
      ),
    ).result.status,
    'rejected',
  );
  passed('material rejection retains its canonical reason');
  const order = outside(first, { order_amount: ' 00123.40 ' });
  const orderReceipt = json(send(order.target, order.values, randomUUID()));
  assert.equal(orderReceipt.result.status, 'ordered');
  assert.equal(orderReceipt.result.orderAmount, '123.40');
  assert.equal(orderReceipt.result.reference, 'Supplier A / order 01');
  assert.deepEqual(orderReceipt.values, order.values);
  passed(
    'outside order amount and delivery details commit in one canonical transaction',
  );
  const eta = source(first);
  const etaReceipt = json(
    send(
      eta.target,
      raw('update_eta', {
        delivery_date: eta.policy.maxDate,
        delivery_window: 'morning',
        order_amount: 'unused',
      }),
      randomUUID(),
    ),
  );
  assert.equal(etaReceipt.result.deliveryDate, eta.policy.maxDate);
  assert.equal(etaReceipt.result.orderAmount, '123.40');
  passed('ETA only changes its selected delivery fields');
  const receive = json(
    send(
      source(first).target,
      raw('confirm_received', {
        received_quantity: ' 0002.500 ',
        reference: 'kept unused',
      }),
      randomUUID(),
    ),
  );
  assert.equal(receive.result.receivedQuantity, '2.500');
  assert.equal(receive.result.status, 'received');
  passed('physical receipt stores only the explicitly entered quantity');
  const amount = json(
    send(
      source(first).target,
      raw('order_amount', {
        order_amount: '000.00',
        delivery_date: 'irrelevant invalid',
      }),
      randomUUID(),
    ),
  );
  assert.equal(amount.result.orderAmount, '0.00');
  passed(
    'later outside amount correction preserves the original exact decimal spelling',
  );
  assert.deepEqual(json(send(firstSource.target, values, key, true)), receipt);
  passed(
    'original decision receipt is immutable after later delivery and amount changes',
  );
  const blank = approved(),
    blankOrder = outside(blank);
  json(send(blankOrder.target, blankOrder.values, randomUUID()));
  const blankReceipt = json(
    send(source(blank).target, raw('confirm_received'), randomUUID()),
  );
  assert.equal(blankReceipt.result.receivedQuantity, null);
  assert.equal(blankReceipt.result.orderAmount, null);
  passed(
    'blank optional amount and received quantity stay unknown instead of inventing full delivery',
  );
  const invalid = approved(),
    invalidOrder = outside(invalid, { order_amount: '1e2' }),
    invalidBefore = snapshot();
  rejects(
    send(invalidOrder.target, invalidOrder.values, randomUUID()),
    '22023',
  );
  assert.deepEqual(snapshot(), invalidBefore);
  passed('invalid optional amount cannot partially order material');
  rejects(
    send(
      invalidOrder.target,
      { ...invalidOrder.values, order_amount: '', delivery_date: '2000-01-01' },
      randomUUID(),
    ),
    '22023',
  );
  assert.deepEqual(snapshot(), invalidBefore);
  passed('aged fresh delivery dates leave the complete material unchanged');
  run(
    `create function public.test_material_details_fail() returns trigger language plpgsql as $$begin if new.order_amount is not null and new.order_amount is distinct from old.order_amount then raise exception 'forced details failure' using errcode='23514';end if;return new;end$$;create trigger test_material_details_fail before update on private.site_material_needs for each row execute function public.test_material_details_fail()`,
  );
  rejects(
    send(
      invalidOrder.target,
      { ...invalidOrder.values, order_amount: '123.45' },
      randomUUID(),
    ),
    '23514',
  );
  assert.deepEqual(snapshot(), invalidBefore);
  run(
    'drop trigger test_material_details_fail on private.site_material_needs;drop function public.test_material_details_fail()',
  );
  passed(
    'detail writer failure rolls back the earlier canonical order and audit events',
  );
  run(
    `create function public.test_material_receipt_fail() returns trigger language plpgsql as $$begin raise exception 'forced receipt failure' using errcode='23514';end$$;create trigger test_material_receipt_fail before update on private.project_material_transition_receipts for each row execute function public.test_material_receipt_fail()`,
  );
  rejects(
    send(
      invalidOrder.target,
      { ...invalidOrder.values, order_amount: '123.45' },
      randomUUID(),
    ),
    '23514',
  );
  assert.deepEqual(snapshot(), invalidBefore);
  run(
    'drop trigger test_material_receipt_fail on private.project_material_transition_receipts;drop function public.test_material_receipt_fail()',
  );
  passed('receipt failure rolls back material state and details atomically');
  const engineer = '22222222-2222-4222-8222-222222222222',
    permissionId = make();
  assert.ok(!source(permissionId, engineer).actions.includes('approve'));
  rejects(
    send(source(permissionId).target, raw('approve'), randomUUID()),
    '40001',
    engineer,
  );
  passed(
    'engineering read access cannot approve or invent ordering permission',
  );
  const permissionFeed = feed();
  run(
    auth(
      `select public.project_material_permission_set(${[org, project, engineer].map(literal).join(',')},true)`,
    ),
  );
  assert.ok(BigInt(feed().revision) > BigInt(permissionFeed.revision));
  assert.ok(source(invalid, engineer).actions.includes('place_outside_order'));
  assert.ok(!source(permissionId, engineer).actions.includes('approve'));
  run(
    auth(
      `select public.project_material_permission_set(${[org, project, engineer].map(literal).join(',')},false)`,
    ),
  );
  assert.ok(!source(invalid, engineer).actions.includes('place_outside_order'));
  passed(
    'ordering delegation invalidates project sources without granting material approval',
  );
  const stale = source(invalid).target;
  run(
    `update private.site_material_needs set notes=notes||' changed' where id=${literal(invalid)};update private.site_material_needs set notes=replace(notes,' changed','') where id=${literal(invalid)}`,
  );
  rejects(
    send(stale, { ...invalidOrder.values, order_amount: '' }, randomUUID()),
    '40001',
  );
  passed('material ABA invalidates an otherwise identical retained target');
  const sellerOrg = '12121212-1212-4212-8212-121212121212',
    supplier = '13131313-1313-4313-8313-131313131313';
  const requestSupplier = (id) => {
    const c = json(
      `select public.project_marketplace_request_context(${literal(org)},${literal(project)})`,
    );
    const t = c.sources.find((x) => x.materialId === id),
      offer = c.offers.find((x) => x.sku === 'RETAINED-CEMENT');
    assert.ok(t && offer);
    return json(
      `select public.project_marketplace_request_commit(${literal(org)},${literal(project)},${literal(JSON.stringify(t))}::jsonb,${literal(JSON.stringify(offer))}::jsonb,${literal(randomUUID())})`,
    );
  };
  const linked = approved(),
    linkedRequest = requestSupplier(linked);
  assert.ok(!source(linked).actions.includes('place_outside_order'));
  rejects(
    send(source(linked).target, outside(linked).values, randomUUID()),
    '22023',
  );
  passed(
    'pending supplier request cannot be replaced with an outside material order',
  );
  run(
    auth(
      `select public.marketplace_order_decide(${[sellerOrg, linkedRequest.order_id, 'reject'].map(literal).join(',')})`,
      supplier,
    ),
  );
  const replacement = outside(linked, { order_amount: '199.00' }),
    replacementReceipt = json(
      send(replacement.target, replacement.values, randomUUID()),
    );
  assert.equal(
    replacementReceipt.result.marketplaceOrderId,
    linkedRequest.order_id,
  );
  assert.equal(replacementReceipt.result.marketplaceStatus, 'rejected');
  assert.equal(replacementReceipt.result.source, 'outside');
  passed(
    'outside replacement preserves the rejected original supplier identity without accepting or paying it',
  );
  const supplierMaterial = approved(),
    supplierRequest = requestSupplier(supplierMaterial);
  run(
    auth(
      `select public.marketplace_order_decide(${[sellerOrg, supplierRequest.order_id, 'accept'].map(literal).join(',')})`,
      supplier,
    ),
  );
  const supplierSource = source(supplierMaterial);
  assert.equal(supplierSource.target.status, 'ordered');
  assert.ok(!supplierSource.actions.includes('order_amount'));
  assert.ok(supplierSource.actions.includes('confirm_received'));
  passed(
    'accepted supplier pricing remains separate from outside amount correction and physical receipt',
  );

  const ctx = run(
    `select to_jsonb(private.mobile_project_feed_deadlines(${literal(org)},${literal(project)}))`,
  );
  assert.ok(ctx);
  const deadlineProof = run(
    `begin;update public.organizations set default_timezone='Pacific/Honolulu' where id=${literal(org)};select set_config('request.jwt.claim.sub',${literal(owner)},true);select ((private.mobile_project_feed_deadlines(${literal(org)},${literal(project)})->>'expires_at')::timestamptz<=((((now() at time zone 'Asia/Kolkata')::date+1)::timestamp) at time zone 'Asia/Kolkata'))::text;rollback;`,
  );
  assert.ok(deadlineProof.split(/\r?\n/).includes('true'), deadlineProof);
  passed(
    'India material policy midnight expires projection even when project timezone differs',
  );
  const grantBefore = JSON.parse(ctx).grant_expires_at;
  const clockAfter = JSON.parse(
    run(
      `begin;update public.organizations set default_timezone='Pacific/Honolulu' where id=${literal(org)};select private.mobile_project_feed_deadlines(${literal(org)},${literal(project)});rollback;`,
    ),
  );
  assert.equal(clockAfter.grant_expires_at, grantBefore);
  passed(
    'material policy boundary never shortens the independent authorization expiry',
  );

  const deleted = make(),
    deletedTarget = source(deleted).target,
    deletedKey = randomUUID(),
    deletedValues = raw('reject', {
      decision_note: 'Original rejected demand',
    }),
    deletedReceipt = json(send(deletedTarget, deletedValues, deletedKey));
  run(`delete from private.site_material_needs where id=${literal(deleted)}`);
  assert.deepEqual(
    json(send(deletedTarget, deletedValues, deletedKey, true)),
    deletedReceipt,
  );
  passed(
    'removed material still exposes only its immutable original receipt under current project read access',
  );
  rejects(
    send(deletedTarget, deletedValues, deletedKey, true),
    '42501',
    '13131313-1313-4313-8313-131313131313',
  );
  passed('supplier account cannot inspect another company material receipt');

  // Real transactions prove that uncertain first delivery cannot be resent or
  // retargeted and fresh distinct receipt keys do not deadlock on project FKs.
  const racing = make(),
    rt = source(racing).target,
    rv = raw('approve', { decision_note: 'Confirmed once' }),
    rk = randomUUID();
  const holder = session(
    send(rt, rv, rk),
    'first material receipt',
    owner,
    true,
  );
  await holder.ready();
  const lookup = json(send(rt, rv, rk, true));
  assert.equal(lookup, null);
  passed('in-flight material receipt lookup remains unknown and nonblocking');
  const waiter = session(send(rt, rv, rk), 'equal material receipt');
  await waiting(waiter, holder);
  holder.finish('commit');
  const [a, b] = await Promise.all([holder.done, waiter.done]);
  assert.equal(a.code, 0, a.error);
  assert.equal(b.code, 0, b.error);
  assert.deepEqual(resultOf(a), resultOf(b));
  passed(
    'equal material submissions share one original receipt and canonical transition',
  );
  const conflictId = make(),
    ct = source(conflictId).target,
    ck = randomUUID();
  const ch = session(
    send(ct, raw('approve', { decision_note: 'Original request' }), ck),
    'original material raw',
    owner,
    true,
  );
  await ch.ready();
  const cw = session(
    send(ct, raw('approve', { decision_note: 'Replacement request' }), ck),
    'different material raw',
  );
  await waiting(cw, ch);
  ch.finish('commit');
  assert.equal((await ch.done).code, 0);
  const cr = await cw.done;
  assert.notEqual(cr.code, 0);
  assert.match(cr.error, /40001/);
  passed('concurrent original raw replacement is rejected');
  const ids = [make(), make()],
    ts = ids.map((id) => source(id).target);
  const dh = session(
    send(ts[0], raw('approve'), randomUUID()),
    'distinct first receipt',
    owner,
    true,
  );
  await dh.ready();
  const dw = session(
    send(ts[1], raw('reject'), randomUUID()),
    'distinct second receipt',
  );
  await waiting(dw, dh);
  dh.finish('commit');
  const ds = await Promise.all([dh.done, dw.done]);
  for (const x of ds) assert.equal(x.code, 0, x.error);
  passed(
    'distinct material receipts serialize project-first without foreign-key deadlock',
  );
  const rolled = make(),
    rt2 = source(rolled).target,
    rk2 = randomUUID();
  const rh = session(
    send(rt2, raw('approve'), rk2),
    'rolled original',
    owner,
    true,
  );
  await rh.ready();
  const rw = session(send(rt2, raw('approve'), rk2), 'after rollback');
  await waiting(rw, rh);
  rh.finish('rollback');
  assert.equal((await rh.done).code, 0);
  assert.equal((await rw.done).code, 0);
  assert.equal(
    json(send(rt2, raw('approve'), rk2, true)).result.status,
    'approved',
  );
  passed('rolled-back delivery leaves no phantom material receipt');
  const detail = approved(),
    detailOrder = outside(detail);
  json(send(detailOrder.target, detailOrder.values, randomUUID()));
  const dt = source(detail).target;
  const detailHolder = session(
    `select public.project_material_details_set(${[org, project, detail].map(literal).join(',')},p_order_amount=>10)`,
    'hosted details first',
    owner,
    true,
  );
  await detailHolder.ready();
  const detailWaiter = session(
    send(dt, raw('order_amount', { order_amount: '20' }), randomUUID()),
    'stale typed details',
  );
  await waiting(detailWaiter, detailHolder);
  detailHolder.finish('commit');
  assert.equal((await detailHolder.done).code, 0);
  const dr = await detailWaiter.done;
  assert.notEqual(dr.code, 0);
  assert.match(dr.error, /40001/);
  passed(
    'hosted details writer and typed command share safe project-first locking',
  );
  for (const ending of ['commit', 'rollback']) {
    const linkedFeed = feed();
    const current = source(supplierMaterial),
      values = raw('update_eta', {
        delivery_date: current.policy.today,
        delivery_window: 'afternoon',
      });
    const orderHolder = session(
      `reset role;update private.marketplace_orders set buyer_name=buyer_name||' changed' where id=${literal(supplierRequest.order_id)};update private.marketplace_orders set buyer_name=replace(buyer_name,' changed','') where id=${literal(supplierRequest.order_id)}`,
      'linked supplier generation ' + ending,
      owner,
      true,
    );
    await orderHolder.ready();
    const typedWaiter = session(
      send(current.target, values, randomUUID()),
      'material waiting on linked order',
    );
    await waiting(typedWaiter, orderHolder);
    orderHolder.finish(ending);
    assert.equal((await orderHolder.done).code, 0);
    const answer = await typedWaiter.done;
    if (ending === 'commit') {
      assert.notEqual(feed().tenant, linkedFeed.tenant);
      assert.notEqual(answer.code, 0);
      assert.match(answer.error, /40001/);
      passed(
        'committed linked supplier ABA holds the material command without lock inversion',
      );
    } else {
      assert.equal(answer.code, 0, answer.error);
      passed(
        'rolled-back linked supplier ABA permits the unchanged original material command',
      );
    }
  }
  const generationFeed = feed(),
    generationTarget = source(supplierMaterial).target;
  run(
    `update private.project_material_transition_order_epochs set generation=gen_random_uuid() where order_id=${literal(supplierRequest.order_id)}`,
  );
  assert.notEqual(feed().tenant, generationFeed.tenant);
  assert.notEqual(
    source(supplierMaterial).target.context,
    generationTarget.context,
  );
  passed(
    'standalone supplier source generation invalidates the projected material inventory',
  );
  assert.equal(
    run(
      `select count(*) from private.mobile_project_feed_dependencies where relation='private.project_material_transition_order_epochs'::regclass and mode='material_order_epoch'`,
    ),
    '1',
  );
  passed(
    'new material source metadata is registered in the existing feed dependency inventory',
  );
  assert.equal(
    run(
      'select count(*) from private.project_material_transition_receipts where receipt is null',
    ),
    '0',
  );
  passed('no failed material command leaves an accepted-looking placeholder');
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^material_transition_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
