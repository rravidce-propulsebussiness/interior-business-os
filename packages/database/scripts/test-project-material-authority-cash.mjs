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
const database = 'material_authority_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'authority_' + randomUUID();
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
      ? 'full canonical database assertions and procurement authority and cash RPC types match'
      : 'procurement authority and cash RPC generated types match the applied schema',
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
    `select id from public.projects where organization_id=${literal(org)} and code='demo-3bhk'`,
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  const engineer = '22222222-2222-4222-8222-222222222222';
  const watchman = '77777777-7777-4777-8777-777777777777';
  const supplier = '13131313-1313-4313-8313-131313131313';
  const sellerOrg = '12121212-1212-4212-8212-121212121212';
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  const permissionContext = (actor = owner) =>
    json(
      `select public.project_material_order_permission_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const cashContext = (actor = owner) =>
    json(
      `select public.project_material_cash_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const targetOf = (source) => {
    assert.ok(source, 'complete exact current source');
    const { submit, blockers, currentValues, ...target } = source;
    assert.equal(submit, true);
    assert.deepEqual(blockers, []);
    assert.deepEqual(
      currentValues,
      'materialId' in target
        ? { supplier: '', amount: '', paid_date: '', reference: '', note: '' }
        : { user_id: '', allowed: 'true' },
    );
    return target;
  };
  const permissionTarget = () => targetOf(permissionContext().source);
  const cashTarget = (id, actor = owner) =>
    targetOf(cashContext(actor).sources.find((x) => x.materialId === id));
  const send = (
    operation,
    target,
    values,
    key,
    lookup = false,
    organization = org,
  ) =>
    `select public.project_material_${operation}_${lookup ? 'receipt_read' : 'commit'}(${[organization, project].map(literal).join(',')},${literal(JSON.stringify(target))}::jsonb,${literal(JSON.stringify(values))}::jsonb,${literal(key)})`;
  const permissionSend = (
    target,
    values,
    key,
    lookup = false,
    organization = org,
  ) => send('order_permission', target, values, key, lookup, organization);
  const cashSend = (target, values, key, lookup = false, organization = org) =>
    send('cash', target, values, key, lookup, organization);
  const delegation = (allowed = true, userId = engineer) => ({
    user_id: userId,
    allowed: String(allowed),
  });
  const cashValues = (extra = {}) => ({
    supplier: '  Supplier cash desk  ',
    amount: ' 00123.40 ',
    paid_date: cashContext().policy.today,
    reference: '  Homeowner voucher 01  ',
    note: '\u00a0Direct homeowner cash evidence\u00a0',
    ...extra,
  });
  const legacyPermission = (allowed = true, userId = engineer) =>
    `select public.project_material_permission_set(${[org, project, userId].map(literal).join(',')},${allowed})`;
  const legacyCash = (id, extra = {}) => {
    const v = cashValues(extra);
    return `select public.project_material_homeowner_cash_paid(${[org, project, id].map(literal).join(',')},${literal(v.amount)}::numeric,${literal(v.paid_date)}::date,${[v.supplier.trim(), v.reference.trim(), v.note.trim()].map(literal).join(',')})`;
  };
  const make = (ordered = true) => {
    const item = 'Procurement evidence ' + randomUUID();
    const result = json(
      `select public.project_site_command(${[org, project, 'material_add'].map(literal).join(',')},${literal(JSON.stringify({ item, quantity: 12.345, unit: 'bags', notes: '' }))}::jsonb)`,
    );
    assert.ok(result.id);
    json(
      `select public.project_site_command(${[org, project, 'material_update'].map(literal).join(',')},${literal(JSON.stringify({ id: result.id, status: 'approved', source: 'undecided', vendor_reference: '' }))}::jsonb)`,
    );
    if (ordered)
      json(
        `select public.project_material_delivery_command(${[org, project, result.id, 'place_outside_order', 'Supplier original order'].map(literal).join(',')},${literal(cashContext().policy.today)}::date,'anytime')`,
      );
    return result.id;
  };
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
  const snapshot = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'team',(select jsonb_agg(to_jsonb(x) order by user_id) from private.site_team x),
    'materials',(select jsonb_agg(to_jsonb(x) order by id) from private.site_material_needs x),
    'receipts',(select jsonb_agg(to_jsonb(x) order by submission_id) from private.project_material_authority_receipts x),
    'events',(select count(*) from private.site_events),
    'finance',(select jsonb_build_array((select count(*) from public.payments),(select count(*) from public.invoices),(select count(*) from public.payment_requests),(select count(*) from public.receipts))))`),
    );
  const feed = () =>
    json(
      `select public.mobile_project_workspace_feed_context(${literal(org)},${literal(project)})`,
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
  const resultOf = (output) =>
    JSON.parse(output.output.split(/\r?\n/).find((x) => x.startsWith('{')));
  const rejectOutcome = (answer, code = '40001') => {
    assert.notEqual(answer.code, 0, answer.error);
    assert.match(answer.error, new RegExp(code), answer.error);
  };
  const successOutcome = (answer) => assert.equal(answer.code, 0, answer.error);

  const initial = snapshot();
  const initialPermission = permissionContext(),
    initialCash = cashContext();
  assert.equal(initialPermission.complete, true);
  assert.equal(initialPermission.can_submit, true);
  assert.ok(
    initialPermission.members.some(
      (x) => x.userId === engineer && x.role === 'site_engineer' && !x.canOrder,
    ),
  );
  assert.ok(!initialPermission.members.some((x) => x.userId === watchman));
  assert.equal(initialCash.complete, true);
  assert.equal(initialCash.policy.today, initialCash.policy.maxDate);
  assert.deepEqual(snapshot(), initial);
  const denied = permissionContext(engineer);
  assert.equal(denied.complete, true);
  assert.equal(denied.can_submit, false);
  assert.equal(denied.source, null);
  assert.deepEqual(denied.members, []);
  assert.deepEqual(cashContext(engineer).sources, []);
  passed(
    'source reads are pure and complete while denied writers retain only project read access',
  );

  const pt = permissionTarget(),
    pv = delegation(),
    pk = randomUUID();
  const unknownBefore = snapshot();
  assert.equal(json(permissionSend(pt, pv, pk, true)), null);
  assert.deepEqual(snapshot(), unknownBefore);
  passed('unknown authority receipt lookup never reserves or mutates');
  const permissionFeed = feed();
  const permissionReceipt = json(permissionSend(pt, pv, pk));
  assert.deepEqual(permissionReceipt.target, pt);
  assert.deepEqual(permissionReceipt.values, pv);
  assert.deepEqual(permissionReceipt.result, {
    userId: engineer,
    allowed: true,
  });
  assert.ok(BigInt(feed().revision) > BigInt(permissionFeed.revision));
  assert.equal(cashContext(engineer).can_submit, true);
  assert.equal(permissionContext(engineer).can_submit, false);
  passed(
    'canonical delegation creates an exact original receipt without granting manager authority',
  );
  const permissionAccepted = snapshot();
  assert.deepEqual(json(permissionSend(pt, pv, pk)), permissionReceipt);
  assert.deepEqual(json(permissionSend(pt, pv, pk, true)), permissionReceipt);
  assert.deepEqual(snapshot(), permissionAccepted);
  rejects(permissionSend(pt, delegation(false), pk), '40001');
  rejects(permissionSend(pt, pv, pk, true, sellerOrg), '42501');
  assert.equal(json(permissionSend(pt, pv, pk, true), engineer), null);
  passed(
    'authority retry is immutable and actor company command identities remain separate',
  );

  const noOpTarget = permissionTarget(),
    noOpKey = randomUUID();
  json(permissionSend(noOpTarget, pv, noOpKey));
  assert.notDeepEqual(permissionTarget(), noOpTarget);
  rejects(permissionSend(noOpTarget, pv, randomUUID()), '40001');
  passed(
    'accepted no-op delegation invalidates another command identity against the old review',
  );
  const legacyNoOp = permissionTarget();
  json(legacyPermission(true));
  assert.notEqual(permissionTarget().context, legacyNoOp.context);
  rejects(permissionSend(legacyNoOp, pv, randomUUID()), '40001');
  passed(
    'legacy no-op delegation also invalidates a previously reviewed command',
  );

  const foreignTarget = permissionTarget();
  rejects(
    permissionSend(foreignTarget, delegation(true, watchman), randomUUID()),
    '40001',
  );
  rejects(
    permissionSend(foreignTarget, delegation(true, supplier), randomUUID()),
    '40001',
  );
  rejects(permissionSend(foreignTarget, pv, randomUUID()), '40001', engineer);
  passed(
    'active eligible role and current manager authority are enforced by the transaction',
  );

  // The canonical upsert preserves an inactive existing site role while a
  // construction role may make that employee eligible for reactivation.
  const inactiveMember = '66666666-6666-4666-8666-666666666666';
  run(`update private.site_team set active=false where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(inactiveMember)};
    insert into private.construction_project_roles(organization_id,project_id,user_id,role,active,assigned_by,updated_by)
    values(${[org, project, inactiveMember, 'procurement'].map(literal).join(',')},true,${literal(owner)},${literal(owner)}) on conflict do nothing`);
  const inactiveChoice = permissionContext().members.find(
    (x) => x.userId === inactiveMember,
  );
  assert.equal(inactiveChoice?.role, 'structural_designer');
  json(
    permissionSend(
      permissionTarget(),
      delegation(true, inactiveMember),
      randomUUID(),
    ),
  );
  assert.equal(
    run(
      `select role from private.site_team where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(inactiveMember)} and active and can_order_materials`,
    ),
    'structural_designer',
  );
  passed(
    'delegation preserves the canonical inactive site-role precedence on reactivation',
  );

  const unicodeCashId = make(),
    unicodeTarget = cashTarget(unicodeCashId);
  const unicodeCash = cashValues({
    supplier: '\u00a0' + '😀'.repeat(200) + '\ufeff',
    reference: '😀'.repeat(200),
    note: '😀'.repeat(1500),
  });
  const unicodeBefore = snapshot();
  for (const [field, text] of [
    ['supplier', '😀'],
    ['supplier', '😀'.repeat(201)],
    ['reference', '😀'.repeat(201)],
    ['note', '😀😀'],
    ['note', '😀'.repeat(1501)],
  ]) {
    const values = { ...unicodeCash, [field]: text },
      key = randomUUID();
    assert.equal(json(cashSend(unicodeTarget, values, key, true)), null);
    rejects(cashSend(unicodeTarget, values, key), '22023');
    assert.deepEqual(snapshot(), unicodeBefore);
  }
  const unicodeKey = randomUUID(),
    unicodeReceipt = json(cashSend(unicodeTarget, unicodeCash, unicodeKey));
  assert.deepEqual(unicodeReceipt.values, unicodeCash);
  assert.equal(unicodeReceipt.result.supplier, '😀'.repeat(200));
  assert.equal(unicodeReceipt.result.reference, '😀'.repeat(200));
  assert.equal(unicodeReceipt.result.note, '😀'.repeat(1500));
  assert.deepEqual(
    JSON.parse(
      run(
        `select jsonb_build_object('supplier',homeowner_paid_to,'reference',homeowner_paid_reference,'note',homeowner_paid_note) from private.site_material_needs where id=${literal(unicodeCashId)}`,
      ),
    ),
    {
      supplier: '😀'.repeat(200),
      reference: '😀'.repeat(200),
      note: '😀'.repeat(1500),
    },
  );
  const unicodeAccepted = snapshot();
  assert.deepEqual(
    json(cashSend(unicodeTarget, unicodeCash, unicodeKey, true)),
    unicodeReceipt,
  );
  assert.deepEqual(
    json(cashSend(unicodeTarget, unicodeCash, unicodeKey)),
    unicodeReceipt,
  );
  assert.deepEqual(snapshot(), unicodeAccepted);
  passed(
    'cash evidence canonical code-point limits match physical records while exact originals and unknown receipt lookups remain unchanged',
  );

  const cashId = make(),
    ct = cashTarget(cashId),
    cv = cashValues(),
    ck = randomUUID();
  const cashBefore = snapshot();
  assert.equal(json(cashSend(ct, cv, ck, true)), null);
  assert.deepEqual(snapshot(), cashBefore);
  const cashReceipt = json(cashSend(ct, cv, ck), engineer);
  assert.deepEqual(cashReceipt.target, ct);
  assert.deepEqual(cashReceipt.values, cv);
  assert.deepEqual(cashReceipt.result, {
    method: 'cash',
    amount: '123.40',
    paidDate: cv.paid_date,
    supplier: cv.supplier.trim(),
    reference: cv.reference.trim(),
    note: cv.note.trim(),
  });
  assert.deepEqual(snapshot().finance, cashBefore.finance);
  assert.equal(
    cashContext().sources.some((x) => x.materialId === cashId),
    false,
  );
  passed(
    'cash evidence preserves raw date amount and reason while creating no company Finance entry',
  );
  const cashAccepted = snapshot();
  assert.deepEqual(json(cashSend(ct, cv, ck), engineer), cashReceipt);
  assert.deepEqual(json(cashSend(ct, cv, ck, true), engineer), cashReceipt);
  assert.deepEqual(snapshot(), cashAccepted);
  rejects(cashSend(ct, { ...cv, amount: '123.4' }, ck), '40001', engineer);
  rejects(cashSend(ct, cv, randomUUID()), '40001');
  rejects(cashSend(ct, cv, pk), '40001');
  passed(
    'accepted cash is recovered only by its original receipt and cannot be relabeled or paid twice',
  );

  json(legacyPermission(false));
  assert.equal(cashContext(engineer).can_submit, false);
  assert.deepEqual(json(cashSend(ct, cv, ck, true), engineer), cashReceipt);
  assert.deepEqual(json(cashSend(ct, cv, ck), engineer), cashReceipt);
  run(`delete from private.site_material_needs where id=${literal(cashId)}`);
  assert.deepEqual(json(cashSend(ct, cv, ck, true), engineer), cashReceipt);
  run(
    `update private.site_team set active=false where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(inactiveMember)}`,
  );
  assert.deepEqual(json(permissionSend(pt, pv, pk, true)), permissionReceipt);
  rejects(cashSend(ct, cv, ck, true), '42501', supplier);
  passed(
    'original receipts survive removed write grants source rows and eligible members under current project read scope',
  );

  const invalidId = make(),
    invalidTarget = cashTarget(invalidId);
  const invalidBefore = snapshot();
  for (const extra of [
    { amount: '1e2' },
    { amount: '1.001' },
    { amount: '0' },
    { amount: '100000000.01' },
    { paid_date: '2026-02-30' },
    { paid_date: '9999-12-31' },
    { paid_date: ' 2026-01-01 ' },
    { supplier: ' ' },
    { note: 'no' },
  ]) {
    rejects(cashSend(invalidTarget, cashValues(extra), randomUUID()), '22023');
    assert.deepEqual(snapshot(), invalidBefore);
  }
  rejects(
    cashSend(
      { ...invalidTarget, status: 'approved' },
      cashValues(),
      randomUUID(),
    ),
    '22023',
  );
  rejects(
    cashSend(invalidTarget, cashValues(), randomUUID()),
    '40001',
    engineer,
  );
  assert.deepEqual(snapshot(), invalidBefore);
  passed(
    'invalid unfinished future and unauthorized cash forms roll back without reservations or payment evidence',
  );

  for (const operation of ['order_permission', 'cash']) {
    run(`create function public.test_authority_receipt_failure() returns trigger language plpgsql as $$begin raise exception 'forced original receipt failure' using errcode='23514';end$$;
      create trigger test_authority_receipt_failure before update on private.project_material_authority_receipts for each row execute function public.test_authority_receipt_failure()`);
    const target =
      operation === 'cash' ? cashTarget(invalidId) : permissionTarget();
    const values = operation === 'cash' ? cashValues() : delegation(true);
    const before = snapshot();
    rejects(send(operation, target, values, randomUUID()), '23514');
    assert.deepEqual(snapshot(), before);
    run(
      'drop trigger test_authority_receipt_failure on private.project_material_authority_receipts;drop function public.test_authority_receipt_failure()',
    );
  }
  passed(
    'receipt completion failure rolls back both canonical delegation and cash side effects atomically',
  );

  for (const operation of ['order_permission', 'cash']) {
    const id = operation === 'cash' ? make() : null;
    const before = operation === 'cash' ? cashTarget(id) : permissionTarget();
    json(legacyPermission(true));
    json(legacyPermission(false));
    const after = operation === 'cash' ? cashTarget(id) : permissionTarget();
    assert.notEqual(after.context, before.context);
    rejects(
      send(
        operation,
        before,
        operation === 'cash' ? cashValues() : delegation(true),
        randomUUID(),
      ),
      '40001',
    );
  }
  const noteId = make(),
    noteTarget = cashTarget(noteId);
  run(
    `update private.site_material_needs set notes=notes||' changed' where id=${literal(noteId)};update private.site_material_needs set notes=replace(notes,' changed','') where id=${literal(noteId)}`,
  );
  rejects(cashSend(noteTarget, cashValues(), randomUUID()), '40001');
  const membershipTarget = permissionTarget();
  run(
    `update public.organization_memberships set status='suspended' where organization_id=${literal(org)} and user_id=${literal(engineer)};update public.organization_memberships set status='active' where organization_id=${literal(org)} and user_id=${literal(engineer)}`,
  );
  rejects(
    permissionSend(membershipTarget, delegation(), randomUUID()),
    '40001',
  );
  const globalTarget = cashTarget(noteId),
    globalFeed = feed();
  run(
    `update private.company_settings_global set marker=gen_random_uuid() where id`,
  );
  rejects(cashSend(globalTarget, cashValues(), randomUUID()), '40001');
  assert.notEqual(feed().global, globalFeed.global);
  passed(
    'authority membership material and global generation ABA invalidate unchanged visible retained forms',
  );

  const supplierMaterial = make(false),
    supplierRequest = requestSupplier(supplierMaterial);
  assert.equal(
    cashContext().sources.some((x) => x.materialId === supplierMaterial),
    false,
  );
  json(
    `select public.marketplace_order_decide(${[sellerOrg, supplierRequest.order_id, 'accept'].map(literal).join(',')})`,
    supplier,
  );
  const supplierTarget = cashTarget(supplierMaterial);
  assert.equal(supplierTarget.marketplaceStatus, 'accepted');
  assert.equal(supplierTarget.marketplaceOrderId, supplierRequest.order_id);
  const supplierLogistics = json(
    `select public.project_material_access_read(${literal(org)},${literal(project)})`,
  ).delivery.find((row) => row.id === supplierMaterial);
  assert.equal(
    supplierLogistics.marketplace_order_id,
    supplierRequest.order_id,
  );
  assert.equal(supplierLogistics.marketplace_status, 'accepted');
  passed(
    'supplier cash eligibility requires the existing accepted linked order',
  );

  // Every holder keeps its real transaction open after the canonical operation.
  // Exact pg_blocking_pids assertions identify the waiting session's blocker.
  for (const operation of ['order_permission', 'cash']) {
    const id = operation === 'cash' ? make() : null;
    const target = operation === 'cash' ? cashTarget(id) : permissionTarget();
    const values = operation === 'cash' ? cashValues() : delegation();
    const key = randomUUID(),
      before = snapshot();
    const holder = session(
      send(operation, target, values, key),
      operation + ' first original',
      owner,
      true,
    );
    await holder.ready();
    assert.equal(json(send(operation, target, values, key, true)), null);
    const waiter = session(
      send(operation, target, values, key),
      operation + ' equal original',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    const answers = await Promise.all([holder.done, waiter.done]);
    answers.forEach(successOutcome);
    assert.deepEqual(resultOf(answers[0]), resultOf(answers[1]));
    assert.equal(snapshot().events, before.events + 1);
  }
  passed(
    'same original concurrent authority and cash commands share one canonical event while lookup remains read-only and nonblocking',
  );

  for (const operation of ['order_permission', 'cash']) {
    const id = operation === 'cash' ? make() : null;
    const target = operation === 'cash' ? cashTarget(id) : permissionTarget();
    const values = operation === 'cash' ? cashValues() : delegation();
    const replacement =
      operation === 'cash'
        ? { ...values, note: 'Another reason' }
        : delegation(false);
    const key = randomUUID();
    const holder = session(
      send(operation, target, values, key),
      operation + ' original raw',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      send(operation, target, replacement, key),
      operation + ' raw replacement',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    successOutcome(await holder.done);
    rejectOutcome(await waiter.done);
  }
  passed(
    'concurrent raw-field replacement cannot overwrite either original receipt',
  );

  for (const operation of ['order_permission', 'cash']) {
    const id = operation === 'cash' ? make() : null;
    const target = operation === 'cash' ? cashTarget(id) : permissionTarget();
    const values = operation === 'cash' ? cashValues() : delegation();
    const holder = session(
      send(operation, target, values, randomUUID()),
      operation + ' distinct original',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      send(operation, target, values, randomUUID()),
      operation + ' distinct identity',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    successOutcome(await holder.done);
    rejectOutcome(await waiter.done);
  }
  passed(
    'distinct new identities serialize current source review and reject a stale delegation or paid material without deadlock',
  );

  for (const operation of ['order_permission', 'cash']) {
    const id = operation === 'cash' ? make() : null;
    const target = operation === 'cash' ? cashTarget(id) : permissionTarget();
    const values = operation === 'cash' ? cashValues() : delegation();
    const key = randomUUID();
    const holder = session(
      send(operation, target, values, key),
      operation + ' rolled original',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      send(operation, target, values, key),
      operation + ' after rollback',
    );
    await waiting(waiter, holder);
    holder.finish('rollback');
    successOutcome(await holder.done);
    successOutcome(await waiter.done);
    assert.ok(json(send(operation, target, values, key, true)));
  }
  passed(
    'rolled-back first delivery leaves no phantom original receipt or duplicate cash event',
  );

  for (const operation of ['order_permission', 'cash']) {
    for (const ending of ['commit', 'rollback']) {
      const id = operation === 'cash' ? make() : null;
      const target = operation === 'cash' ? cashTarget(id) : permissionTarget();
      const values = operation === 'cash' ? cashValues() : delegation(false);
      const legacy =
        operation === 'cash' ? legacyCash(id) : legacyPermission(false);
      const holder = session(
        legacy,
        operation + ' canonical hosted first',
        owner,
        true,
      );
      await holder.ready();
      const waiter = session(
        send(operation, target, values, randomUUID()),
        operation + ' waits on hosted writer',
      );
      await waiting(waiter, holder);
      holder.finish(ending);
      successOutcome(await holder.done);
      if (ending === 'commit') rejectOutcome(await waiter.done);
      else successOutcome(await waiter.done);
      if (operation === 'order_permission') json(legacyPermission(true));
    }
  }
  passed(
    'legacy authority and cash writers use the same lock order with commit invalidation and rollback recovery',
  );

  for (const ending of ['commit', 'rollback']) {
    const target = cashTarget(supplierMaterial),
      values = cashValues();
    const holder = session(
      `reset role;update private.marketplace_orders set buyer_name=buyer_name||' changed' where id=${literal(supplierRequest.order_id)};update private.marketplace_orders set buyer_name=replace(buyer_name,' changed','') where id=${literal(supplierRequest.order_id)}`,
      'linked supplier ABA ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      cashSend(target, values, randomUUID()),
      'cash linked supplier waiter',
    );
    await waiting(waiter, holder);
    holder.finish(ending);
    successOutcome(await holder.done);
    if (ending === 'commit') rejectOutcome(await waiter.done);
    else successOutcome(await waiter.done);
  }
  passed(
    'linked supplier ABA waits in order-first sequence and never confirms stale cash evidence',
  );

  const membershipId = make(),
    membershipCashTarget = cashTarget(membershipId),
    membershipValues = cashValues();
  const membershipHolder = session(
    `reset role;update public.organization_memberships set status='suspended' where organization_id=${literal(org)} and user_id=${literal(engineer)}`,
    'membership revocation first',
    owner,
    true,
  );
  await membershipHolder.ready();
  const membershipWaiter = session(
    cashSend(membershipCashTarget, membershipValues, randomUUID()),
    'cash authority recheck after wait',
    engineer,
  );
  await waiting(membershipWaiter, membershipHolder);
  membershipHolder.finish('commit');
  successOutcome(await membershipHolder.done);
  rejectOutcome(await membershipWaiter.done, '42501');
  run(
    `update public.organization_memberships set status='active' where organization_id=${literal(org)} and user_id=${literal(engineer)}`,
  );
  passed(
    'authority is rechecked after a concurrent organization membership revocation',
  );

  // Direct rows cannot forge accepted acknowledgments, including privileged
  // accidental replacements of an already completed immutable receipt.
  rejects('select * from private.project_material_authority_receipts', '42501');
  rejects(
    `reset role;update private.project_material_authority_receipts set receipt=receipt where submission_id=${literal(pk)}`,
    '40001',
  );
  rejects(
    `reset role;delete from private.project_material_authority_receipts where submission_id=${literal(pk)}`,
    '40001',
  );
  rejects(
    `reset role;set local role anon;select public.project_material_order_permission_context(${literal(org)},${literal(project)})`,
    '42501',
  );
  assert.equal(
    run(
      'select count(*) from private.project_material_authority_receipts where receipt is null or completed_at is null',
    ),
    '0',
  );
  assert.equal(
    run(
      `select count(*) from private.mobile_project_feed_dependencies where (relation='private.company_settings_global'::regclass and mode='global') or (relation='private.company_settings_sources'::regclass and mode='tenant') or (relation='private.project_material_authority_receipts'::regclass and mode='project')`,
    ),
    '3',
  );
  passed(
    'receipt storage rejects direct mutation and every new source dependency participates in project invalidation',
  );
  const beforeCapacity = snapshot();
  const capacity =
    run(`begin;select set_config('request.jwt.claim.sub',${literal(owner)},true);
    do $$declare actor uuid;begin for i in 1..251 loop
      actor=gen_random_uuid();
      insert into auth.users(id,email) values(actor,'authority-capacity-'||actor::text||'@example.test');
      insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},actor,'active');
      insert into private.site_team(organization_id,project_id,user_id,role,active,can_order_materials)
       values(${literal(org)},${literal(project)},actor,'site_engineer',true,false);
    end loop;end$$;
    select public.project_material_order_permission_context(${literal(org)},${literal(project)});rollback;`);
  const crowded = JSON.parse(
    capacity.split(/\r?\n/).find((line) => line.startsWith('{')),
  );
  assert.equal(crowded.complete, false);
  assert.equal(crowded.can_submit, false);
  assert.equal(crowded.source, null);
  assert.deepEqual(crowded.members, []);
  assert.equal(typeof crowded.reason, 'string');
  assert.deepEqual(snapshot(), beforeCapacity);
  passed(
    'over-capacity eligible team is incomplete and never exposed as a truncated editable list',
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^material_authority_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
