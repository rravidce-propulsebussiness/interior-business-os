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
const database = 'operation_requests_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'request_' + randomUUID();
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
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical)
    passed(
      'the complete canonical database regression suite accepts the additive request migration',
    );
  if (!process.argv.includes('--skip-types')) {
    for (const mode of process.argv.includes('--generate-types')
      ? [[], ['--check']]
      : [['--check']]) {
      const types = spawnSync(
        process.execPath,
        ['packages/database/scripts/generate-types.mjs', ...mode],
        {
          encoding: 'utf8',
          timeout: 30000,
          env: { ...process.env, TEST_DATABASE_URL: connection },
        },
      );
      assert.equal(types.error, undefined);
      assert.equal(types.status, 0, types.stderr);
    }
    passed('applied request RPC types match the generated catalog');
  }
  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
    /rollback;\s*$/i,
    '',
  );
  const inventory = readFileSync(
    file('tests/operations-inventory.sql'),
    'utf8',
  );
  const boundary = ' payload=jsonb_build_object';
  assert.ok(inventory.includes(boundary));
  run(
    execution +
      `reset role;delete from public.organization_entitlements where organization_id=${literal(org)} and not enabled and module_id in(select id from public.modules where key='billing');set local request.jwt.claim.sub=${literal(owner)};set local role authenticated;` +
      inventory.slice(0, inventory.indexOf(boundary)) +
      'end$$;commit;',
  );
  const project = run(
    `select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'`,
  );
  const store = run(
    "select id from public.inventory_locations where name='Central store'",
  );
  const site = run(
    "select id from public.inventory_locations where name='Project site'",
  );
  const variant = run(
    "select id from public.material_variants where code='TEST-PLY-18'",
  );
  [project, store, site, variant].forEach((id) =>
    assert.match(id, /^[0-9a-f-]{36}$/),
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb';
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  const context = (actor = owner) =>
    json(
      `select public.operation_request_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const source = (id, actor = owner) => {
    const current = context(actor);
    assert.equal(current.complete, true);
    const result = id
      ? current.sources.find((s) => s.target.requestId === id)
      : current.creation;
    assert.ok(result, 'complete current request source');
    return result;
  };
  const createValues = (extra = {}) => ({
    source_location_id: store,
    destination_location_id: site,
    reason: '  Exact original material request  ',
    items: [{ variant_id: variant, unit: 'sheet', quantity: '7.000000' }],
    ...extra,
  });
  const rpc = (
    operation,
    target,
    values,
    submission,
    lookup = false,
    scope = project,
    organization = org,
  ) =>
    `select public.operation_request_${lookup ? 'receipt_read' : 'commit'}(${literal(organization)},${literal(scope)},${literal(operation)},${value(target)},${value(values)},${literal(submission)})`;
  const send = (operation, id, values, actor = owner) => {
    const target = source(id, actor).target,
      key = randomUUID();
    const receipt = json(rpc(operation, target, values, key), actor);
    return { target, key, values, operation, receipt };
  };
  const create = (extra = {}, actor = owner) =>
    send('request_create', null, createValues(extra), actor);
  const legacy = (operation, fields) =>
    `select public.operations_issue_request(${literal(org)},${literal(operation)},${value(fields)})`;
  const snapshot = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'requests',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.material_issue_requests r where organization_id=${literal(org)}),
    'items',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.material_issue_request_items r where organization_id=${literal(org)}),
    'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.operation_request_receipts r where organization_id=${literal(org)}),
    'sources',(select to_jsonb(r) from private.operation_request_sources r where organization_id=${literal(org)}),
    'recordSources',(select coalesce(jsonb_agg(to_jsonb(r) order by request_id),'[]') from private.operation_request_record_sources r where organization_id=${literal(org)}),
    'events',(select count(*) from public.project_execution_events where organization_id=${literal(org)}),
    'stock',(select count(*) from public.inventory_transactions where organization_id=${literal(org)}),
    'audit',(select count(*) from public.audit_logs where organization_id=${literal(org)}),
    'sequence',(select coalesce(jsonb_agg(to_jsonb(r) order by kind,year),'[]') from private.finance_sequences r where organization_id=${literal(org)}))`),
    );
  const rejects = (sql, code = '40001', actor = owner) => {
    const r = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 35000,
    });
    assert.notEqual(r.status, 0, 'must reject: ' + sql);
    assert.match(r.stderr, new RegExp(code + ':'), r.stderr);
    assert.doesNotMatch(r.stderr, /40P01:/, 'no deadlock');
  };
  const outcome = (answer, code) => {
    if (code) {
      assert.notEqual(answer.code, 0);
      assert.match(answer.error, new RegExp(code + ':'));
    } else assert.equal(answer.code, 0, answer.error);
    assert.doesNotMatch(answer.error, /40P01:/);
  };
  const resultOf = (answer) =>
    JSON.parse(
      answer.output.split(/\r?\n/).find((line) => line.startsWith('{')),
    );

  const firstContext = context();
  assert.equal(firstContext.complete, true);
  assert.deepEqual(firstContext.creation.actions, ['request_create']);
  assert.ok(firstContext.choices.stores.some((s) => s.id === store));
  assert.ok(firstContext.choices.sites.every((s) => s.projectId === project));
  assert.equal(
    firstContext.choices.materials.find((m) => m.id === variant).unit,
    'sheet',
  );
  const firstTarget = firstContext.creation.target,
    firstValues = createValues(),
    firstKey = randomUUID();
  const beforeRead = snapshot();
  assert.equal(
    json(rpc('request_create', firstTarget, firstValues, firstKey, true)),
    null,
  );
  assert.equal(
    json(
      rpc(
        'request_create',
        firstTarget,
        { ...firstValues, reason: '', items: [] },
        randomUUID(),
        true,
      ),
    ),
    null,
  );
  assert.deepEqual(snapshot(), beforeRead);
  passed(
    'context and unknown original receipt reads do not reserve mutate or normalize requests',
  );

  const firstReceipt = json(
    rpc('request_create', firstTarget, firstValues, firstKey),
  );
  assert.deepEqual(firstReceipt.target, firstTarget);
  assert.deepEqual(firstReceipt.values, firstValues);
  assert.equal(firstReceipt.result.entity, 'material_issue_requests');
  assert.equal(firstReceipt.result.version, 1);
  assert.equal(firstReceipt.result.status, 'draft');
  const firstId = firstReceipt.result.id;
  assert.equal(source(firstId).reason, firstValues.reason);
  assert.equal(source(firstId).items[0].quantity, '7.000000');
  assert.equal(snapshot().stock, beforeRead.stock);
  const afterCreate = snapshot();
  assert.deepEqual(
    json(rpc('request_create', firstTarget, firstValues, firstKey)),
    firstReceipt,
  );
  assert.deepEqual(
    json(rpc('request_create', firstTarget, firstValues, firstKey, true)),
    firstReceipt,
  );
  assert.deepEqual(snapshot(), afterCreate);
  rejects(
    rpc(
      'request_create',
      firstTarget,
      { ...firstValues, reason: 'Same normalized reason' },
      firstKey,
    ),
  );
  passed(
    'creation stores exact raw inputs once and only its original identity recovers the created record',
  );

  const independentValues = createValues({
      reason: '  Separately queued demand from the same reviewed catalog  ',
      items: [{ variant_id: variant, unit: 'sheet', quantity: '5.000001' }],
    }),
    independentKey = randomUUID(),
    independentReceipt = json(
      rpc('request_create', firstTarget, independentValues, independentKey),
    );
  assert.notEqual(independentReceipt.result.id, firstId);
  assert.deepEqual(independentReceipt.target, firstTarget);
  assert.deepEqual(independentReceipt.values, independentValues);
  assert.deepEqual(context().creation.target, firstTarget);
  assert.deepEqual(
    json(rpc('request_create', firstTarget, independentValues, independentKey)),
    independentReceipt,
  );
  const unchangedFirstSource = source(firstId).target;
  send('request_submit', independentReceipt.result.id, {});
  send('request_cancel', independentReceipt.result.id, {
    reason: 'This separate demand is no longer needed',
  });
  assert.deepEqual(source(firstId).target, unchangedFirstSource);
  assert.deepEqual(context().creation.target, firstTarget);
  assert.deepEqual(
    json(rpc('request_create', firstTarget, firstValues, firstKey)),
    firstReceipt,
  );
  passed(
    'independent queued creations and unrelated request changes preserve unchanged authority and record review sources',
  );

  const submitted = send('request_submit', firstId, {});
  assert.equal(submitted.receipt.result.status, 'submitted');
  const approvalValues = {
    items: source(firstId).items.map((i) => ({
      id: i.id,
      approved_quantity: '3.000000',
    })),
  };
  const approved = send('request_approve', firstId, approvalValues);
  assert.equal(approved.receipt.result.status, 'approved');
  assert.equal(source(firstId).items[0].approvedQuantity, '3');
  const cancelled = send('request_cancel', firstId, {
    reason: '  Customer changed the planned work  ',
  });
  assert.equal(cancelled.receipt.result.status, 'cancelled');
  assert.deepEqual(
    json(
      rpc(
        approved.operation,
        approved.target,
        approved.values,
        approved.key,
        true,
      ),
    ),
    approved.receipt,
  );
  const rejection = create();
  const unicodeReason = 'a'.repeat(9000) + '😀'.repeat(700);
  const rejectionBefore = snapshot();
  rejects(
    rpc(
      'request_reject',
      source(rejection.receipt.result.id).target,
      { reason: 'a'.repeat(10001) },
      randomUUID(),
    ),
    '22023',
  );
  assert.deepEqual(snapshot(), rejectionBefore);
  const rejected = send('request_reject', rejection.receipt.result.id, {
    reason: unicodeReason,
  });
  assert.equal(rejected.receipt.result.status, 'rejected');
  assert.equal(rejected.receipt.values.reason, unicodeReason);
  passed(
    'request rejection accepts canonical code points above 10000 UTF-16 units while preserving the exact raw original',
  );
  passed(
    'all four transitions use canonical status quantity and version rules and preserve later receipt recovery',
  );

  const invalidTarget = source(null).target,
    invalidBefore = snapshot();
  for (const extra of [
    { reason: '' },
    { reason: 'ab' },
    { reason: '😀😀' },
    { reason: 'x'.repeat(3001) },
    { items: [] },
    { items: [{ variant_id: variant, unit: 'sheet', quantity: '1e2' }] },
    { items: [{ variant_id: variant, unit: 'sheet', quantity: '0' }] },
    { items: [{ variant_id: variant, unit: 'wrong unit', quantity: '1' }] },
    { items: [...firstValues.items, ...firstValues.items] },
    { source_location_id: site },
    { destination_location_id: store },
  ]) {
    rejects(
      rpc('request_create', invalidTarget, createValues(extra), randomUUID()),
      '22023',
    );
    assert.deepEqual(snapshot(), invalidBefore);
  }
  const exactText = create({ reason: ' 😀😀😀 ' });
  assert.equal(exactText.receipt.values.reason, ' 😀😀😀 ');
  passed(
    'unfinished invalid duplicate and foreign-choice requests leave no reservations or business effects',
  );
  const make = (operation, actor = owner) => {
    if (operation === 'request_create')
      return {
        operation,
        target: source(null, actor).target,
        values: createValues(),
        key: randomUUID(),
      };
    const opened = create({}, actor),
      id = opened.receipt.result.id;
    if (operation === 'request_approve') send('request_submit', id, {}, actor);
    const current = source(id, actor);
    const values =
      operation === 'request_submit'
        ? {}
        : operation === 'request_approve'
          ? {
              items: current.items.map((i) => ({
                id: i.id,
                approved_quantity: '3.000000',
              })),
            }
          : { reason: 'Original reviewed decision' };
    return { operation, target: current.target, values, key: randomUUID() };
  };
  const mutation = (c, readOnly = false) =>
    rpc(c.operation, c.target, c.values, c.key, readOnly);
  const actions = [
    'request_create',
    'request_submit',
    'request_approve',
    'request_reject',
    'request_cancel',
  ];
  for (const action of actions) {
    const c = make(action),
      before = snapshot();
    run(`create function public.test_request_receipt_failure() returns trigger language plpgsql as $$begin raise exception 'forced original receipt failure' using errcode='23514';end$$;
      create trigger test_request_receipt_failure before update on private.operation_request_receipts for each row execute function public.test_request_receipt_failure()`);
    rejects(mutation(c), '23514');
    assert.deepEqual(snapshot(), before);
    run(
      'drop trigger test_request_receipt_failure on private.operation_request_receipts;drop function public.test_request_receipt_failure()',
    );
  }
  passed(
    'receipt completion failure rolls back every canonical request mutation and numbering effect',
  );
  const borrowed = create(),
    borrowedId = borrowed.receipt.result.id;
  const originalWriter = run(
    "select pg_get_functiondef('public.operations_issue_request(uuid,text,jsonb)'::regprocedure)",
  );
  const wrongOriginal = make('request_create'),
    beforeWrongWriter = snapshot();
  run(
    `create or replace function public.operations_issue_request(p_organization_id uuid,p_operation text,p_input jsonb) returns uuid language plpgsql security definer set search_path='' as $$begin return ${literal(borrowedId)}::uuid;end$$`,
  );
  rejects(mutation(wrongOriginal));
  assert.deepEqual(snapshot(), beforeWrongWriter);
  run(originalWriter);
  passed(
    'an existing matching row returned by a writer is never invented as a new creation receipt',
  );
  for (const [label, statement] of [
    [
      'location',
      `update public.inventory_locations set active=false where id=${literal(store)};update public.inventory_locations set active=true where id=${literal(store)}`,
    ],
    [
      'variant',
      `update public.material_variants set status='inactive' where id=${literal(variant)};update public.material_variants set status='active' where id=${literal(variant)}`,
    ],
    [
      'conversion',
      `do $$declare prior uuid;next_id uuid;begin select active_conversion_id into prior from public.material_variants where id=${literal(variant)};
      insert into public.material_unit_conversions(organization_id,variant_id,purchase_unit,consumption_unit,consumption_per_purchase,purchase_increment,reason)
       select organization_id,variant_id,purchase_unit,consumption_unit,consumption_per_purchase,purchase_increment,'Revised unit evidence' from public.material_unit_conversions where id=prior returning id into next_id;
      update public.material_variants set active_conversion_id=next_id where id=${literal(variant)};update public.material_variants set active_conversion_id=prior where id=${literal(variant)};end$$`,
    ],
    [
      'project',
      `update public.projects set name=name||' changed' where id=${literal(project)};update public.projects set name=replace(name,' changed','') where id=${literal(project)}`,
    ],
  ]) {
    const c = make('request_create');
    run(statement);
    assert.notEqual(
      source(null).target.context,
      c.target.context,
      label + ' changes the complete source',
    );
    rejects(mutation(c));
  }
  const changedItems = make('request_approve');
  const itemId = changedItems.values.items[0].id;
  run(
    `update public.material_issue_request_items set quantity='8' where id=${literal(itemId)};update public.material_issue_request_items set quantity='7.000000' where id=${literal(itemId)}`,
  );
  rejects(mutation(changedItems));
  passed(
    'project store variant unit and complete item inventory ABA invalidate unchanged visible review targets',
  );
  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = randomUUID();
  run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into auth.users(id,email) values(${literal(member)},'retained-request-member@example.test');
    insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},${literal(member)},'active');
    insert into public.roles(id,organization_id,key,name) values(${literal(memberRole)},${literal(org)},'retained_request_member','Retained request member');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions
      where key in ('material_issue.view','material_issue.request','material_issue.approve','execution.view','inventory.view','material.view');
    insert into public.membership_roles(organization_id,membership_id,role_id) select ${literal(org)},id,${literal(memberRole)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};
    insert into public.project_execution_members(organization_id,project_id,user_id) values(${literal(org)},${literal(project)},${literal(member)});commit;`);
  const grants = (keys, enabled) =>
    enabled
      ? `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in (${keys.map(literal).join(',')}) on conflict do nothing`
      : `delete from public.role_permissions where role_id=${literal(memberRole)} and permission_id in(select id from public.permissions where key in (${keys.map(literal).join(',')}))`;
  const memberOriginal = create({}, member),
    heldMember = make('request_create', member);
  run(grants(['material_issue.request', 'material_issue.approve'], false));
  assert.equal(context(member).can_submit, false);
  assert.deepEqual(
    json(mutation(memberOriginal, true), member),
    memberOriginal.receipt,
  );
  assert.deepEqual(
    json(mutation(memberOriginal), member),
    memberOriginal.receipt,
  );
  rejects(mutation(heldMember), '40001', member);
  run(grants(['material_issue.request', 'material_issue.approve'], true));
  rejects(mutation(heldMember), '40001', member);
  assert.equal(
    json(
      rpc('request_create', firstTarget, firstValues, firstKey, true),
      member,
    ),
    null,
  );
  run(grants(['material_issue.view'], false));
  rejects(mutation(memberOriginal, true), '42501', member);
  run(grants(['material_issue.view'], true));
  passed(
    'write permission loss preserves original receipts while current read revocation and foreign actors cannot recover them',
  );
  const withoutRow = create(),
    deletedId = withoutRow.receipt.result.id;
  run(
    `delete from public.material_issue_request_items where request_id=${literal(deletedId)};delete from public.material_issue_requests where id=${literal(deletedId)}`,
  );
  assert.deepEqual(json(mutation(withoutRow, true)), withoutRow.receipt);
  passed(
    'receipt recovery is independent of later target deletion or terminal source state',
  );
  for (const action of actions) {
    const c = make(action),
      before = snapshot();
    const holder = session(
      mutation(c),
      action + ' first original',
      owner,
      true,
    );
    await holder.ready();
    assert.equal(json(mutation(c, true)), null);
    const waiter = session(mutation(c), action + ' same original');
    await waiting(waiter, holder);
    holder.finish('commit');
    const answers = await Promise.all([holder.done, waiter.done]);
    answers.forEach((a) => outcome(a));
    assert.deepEqual(resultOf(answers[0]), resultOf(answers[1]));
    assert.equal(snapshot().events, before.events + 1);
  }
  passed(
    'same original concurrent commands share one canonical event and receipt lookup remains nonblocking',
  );
  for (const action of actions) {
    const c = make(action);
    const changed =
      action === 'request_submit'
        ? { ...c, target: { ...c.target, version: c.target.version + 1 } }
        : {
            ...c,
            values:
              action === 'request_approve'
                ? { items: [{ ...c.values.items[0], approved_quantity: '2' }] }
                : { ...c.values, reason: 'Another original reason' },
          };
    const holder = session(
      mutation(c),
      action + ' immutable original',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(changed), action + ' changed original');
    await waiting(waiter, holder);
    holder.finish('commit');
    outcome(await holder.done);
    outcome(await waiter.done, '40001');
  }
  passed(
    'concurrent UUID reuse cannot replace the original action target or raw values',
  );
  for (const action of actions) {
    const c = make(action),
      before = snapshot(),
      second = {
        ...c,
        key: randomUUID(),
        values:
          action === 'request_create'
            ? createValues({
                reason: 'Independent demand from the same captured source',
              })
            : c.values,
      };
    const holder = session(
      mutation(c),
      action + ' first identity',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(second), action + ' distinct identity');
    await waiting(waiter, holder);
    holder.finish('commit');
    const answers = await Promise.all([holder.done, waiter.done]);
    outcome(answers[0]);
    outcome(answers[1], action === 'request_create' ? undefined : '40001');
    if (action === 'request_create') {
      assert.notEqual(
        resultOf(answers[0]).result.id,
        resultOf(answers[1]).result.id,
      );
      assert.deepEqual(resultOf(answers[1]).values, second.values);
      assert.deepEqual(context().creation.target, c.target);
      assert.equal(snapshot().events, before.events + 2);
    } else assert.equal(snapshot().events, before.events + 1);
  }
  passed(
    'distinct identities serialize independent creations successfully and reject competing transitions on one stale source',
  );
  for (const action of ['request_create', 'request_approve']) {
    const c = make(action),
      before = snapshot();
    const holder = session(
      mutation(c),
      action + ' first rollback',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(c), action + ' after rollback');
    await waiting(waiter, holder);
    holder.finish('rollback');
    outcome(await holder.done);
    outcome(await waiter.done);
    assert.equal(snapshot().events, before.events + 1);
    assert.ok(json(mutation(c, true)));
  }
  passed(
    'rolled back first deliveries leave no phantom receipt or duplicate request',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = make('request_submit');
    const holder = session(
      legacy('submit', { id: c.target.requestId, version: c.target.version }),
      'legacy request ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      mutation(c),
      'retained request waits on legacy writer',
    );
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
  }
  const reverseLegacy = make('request_submit');
  const reverseHolder = session(
    mutation(reverseLegacy),
    'retained request first',
    owner,
    true,
  );
  await reverseHolder.ready();
  const reverseWaiter = session(
    legacy('submit', {
      id: reverseLegacy.target.requestId,
      version: reverseLegacy.target.version,
    }),
    'legacy waits on retained writer',
  );
  await waiting(reverseWaiter, reverseHolder);
  reverseHolder.finish('commit');
  outcome(await reverseHolder.done);
  outcome(await reverseWaiter.done, '40001');
  passed(
    'legacy and retained request writers share the canonical organization-first lock order in both directions',
  );
  const heldProject = make('request_create'),
    projectBusyBefore = snapshot();
  const projectHolder = session(
    `reset role;select 1 from public.projects where id=${literal(project)} for update`,
    'existing project-first writer',
    owner,
    true,
  );
  await projectHolder.ready();
  const projectWaiter = session(
    mutation(heldProject),
    'request avoids an inverse project FK wait',
  );
  outcome(await projectWaiter.done, '40001');
  projectHolder.finish('rollback');
  outcome(await projectHolder.done);
  assert.deepEqual(snapshot(), projectBusyBefore);
  assert.equal(json(mutation(heldProject, true)), null);
  passed(
    'a project-first writer cannot deadlock a retained request through its project foreign key',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = make('request_approve'),
      before = snapshot();
    const holder = session(
      `reset role;update public.material_issue_request_items set quantity='8' where id=${literal(c.values.items[0].id)};update public.material_issue_request_items set quantity='7.000000' where id=${literal(c.values.items[0].id)}`,
      'direct complete item inventory change ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      mutation(c),
      'request avoids inverse item generation wait',
    );
    await waiting(waiter, holder);
    assert.equal(json(mutation(c, true)), null);
    assert.deepEqual(snapshot(), before);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
    if (ending === 'rollback') {
      assert.equal(json(mutation(c, true)).result.status, 'approved');
      assert.equal(snapshot().events, before.events + 1);
    } else {
      assert.notEqual(
        source(c.target.requestId).target.context,
        c.target.context,
      );
      rejects(mutation(c));
    }
  }
  const heldItem = make('request_approve'),
    heldItemBefore = snapshot();
  const itemHolder = session(
    `reset role;select 1 from public.material_issue_request_items where id=${literal(heldItem.values.items[0].id)} for update`,
    'maintenance holds an item before requesting its generation',
    owner,
    true,
  );
  await itemHolder.ready();
  const itemWaiter = session(
    mutation(heldItem),
    'request avoids inverse item row wait',
  );
  outcome(await itemWaiter.done, '40001');
  itemHolder.finish('rollback');
  outcome(await itemHolder.done);
  assert.deepEqual(snapshot(), heldItemBefore);
  assert.equal(json(mutation(heldItem, true)), null);
  passed(
    'direct item changes cannot invert request generation locks and rolled back inventory changes remain eligible',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = make('request_create');
    const holder = session(
      'reset role;update private.company_settings_global set marker=gen_random_uuid() where id',
      'global authority source ' + ending,
      owner,
      true,
    );
    await holder.ready();
    assert.deepEqual(
      json(rpc('request_create', firstTarget, firstValues, firstKey, true)),
      firstReceipt,
    );
    const waiter = session(
      mutation(c),
      'request waits for current global authority',
    );
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
  }
  passed(
    'global authority changes serialize new review while stored receipt recovery remains read-only',
  );
  for (const [label, statement, code] of [
    ['write grant', grants(['material_issue.request'], false), '40001'],
    [
      'membership',
      `update public.organization_memberships set status='suspended' where organization_id=${literal(org)} and user_id=${literal(member)}`,
      '42501',
    ],
    [
      'project access',
      `update public.project_execution_members set active=false where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(member)}`,
      '42501',
    ],
  ]) {
    const c = make('request_create', member);
    const holder = session(
      'reset role;' + statement,
      label + ' revocation first',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(c), label + ' new command', member);
    await waiting(waiter, holder);
    holder.finish('commit');
    outcome(await holder.done);
    outcome(await waiter.done, code);
    run(grants(['material_issue.request'], true));
    run(`update public.organization_memberships set status='active' where organization_id=${literal(org)} and user_id=${literal(member)};
      update public.project_execution_members set active=true where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(member)}`);
  }
  passed(
    'current write membership and project grants are rechecked after real competing revocations',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = make('request_create');
    const holder = session(
      `reset role;update public.inventory_locations set notes=notes||' changed' where id=${literal(store)};update public.inventory_locations set notes=replace(notes,' changed','') where id=${literal(store)}`,
      'current store source ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(c), 'creation source after wait');
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
  }
  passed(
    'complete creation choice changes wait and fail stale while rolled back choice changes remain eligible',
  );
  const receiptItem = run(
    'select gi.id from public.goods_receipt_items gi join public.purchase_order_items pi on pi.id=gi.po_item_id where pi.variant_id is not null',
  );
  const stock = (operation, fields) =>
    `select public.operations_stock(${literal(org)},${literal(operation)},${value({ project_id: project, reason: 'Material request race fixture', idempotency_key: randomUUID(), ...fields })})`;
  run(
    auth(
      stock('purchase_receipt', {
        receipt_item_id: receiptItem,
        destination_location_id: store,
      }),
    ),
  );
  const lot = run(
    `select id from public.inventory_lots where receipt_item_id=${literal(receiptItem)}`,
  );
  for (const ending of ['commit', 'rollback']) {
    const c = make('request_approve');
    json(mutation(c));
    const current = source(c.target.requestId);
    const later = {
      ...c,
      target: current.target,
      values: {
        items: current.items.map((i) => ({ id: i.id, approved_quantity: '5' })),
      },
      key: randomUUID(),
    };
    const holder = session(
      stock('issue_to_site', {
        lot_id: lot,
        source_location_id: store,
        destination_location_id: site,
        request_item_id: current.items[0].id,
        quantity: '1',
      }),
      'stock issue ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(later), 'approval races stock issuance');
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
    if (ending === 'commit') {
      const after = source(c.target.requestId);
      assert.equal(after.status, 'partially_issued');
      assert.deepEqual(after.actions, ['request_approve']);
      const additional = send('request_approve', c.target.requestId, {
        items: after.items.map((i) => ({
          id: i.id,
          approved_quantity: '5.000000',
        })),
      });
      assert.equal(additional.receipt.result.status, 'partially_issued');
      rejects(
        rpc(
          'request_approve',
          source(c.target.requestId).target,
          {
            items: after.items.map((i) => ({
              id: i.id,
              approved_quantity: '4',
            })),
          },
          randomUUID(),
        ),
        '22023',
      );
      const holderAnswer = await holder.done;
      const issue = holderAnswer.output
        .split(/\r?\n/)
        .find((line) => /^[0-9a-f-]{36}$/.test(line));
      assert.ok(issue);
      const beforeReversal = source(c.target.requestId).target;
      run(auth(stock('reversal', { original_transaction_id: issue })));
      rejects(
        rpc('request_approve', beforeReversal, later.values, randomUUID()),
      );
    }
  }
  passed(
    'stock issue and reversal invalidate approval review while canonical additional approval preserves issued demand',
  );
  const deniedBefore = snapshot();
  rejects('select * from private.operation_request_receipts', '42501');
  rejects(
    `reset role;update private.operation_request_receipts set receipt=receipt where submission_id=${literal(firstKey)}`,
    '40001',
  );
  rejects(
    `reset role;delete from private.operation_request_receipts where submission_id=${literal(firstKey)}`,
    '40001',
  );
  rejects(
    `reset role;set local role anon;select public.operation_request_context(${literal(org)},${literal(project)})`,
    '42501',
  );
  rejects(
    rpc(
      'request_create',
      firstTarget,
      firstValues,
      randomUUID(),
      true,
      randomUUID(),
    ),
    '42501',
  );
  rejects(
    rpc(
      'request_create',
      firstTarget,
      firstValues,
      firstKey,
      true,
      project,
      randomUUID(),
    ),
    '42501',
  );
  assert.deepEqual(snapshot(), deniedBefore);
  assert.equal(
    run(
      'select count(*) from private.operation_request_receipts where receipt is null or completed_at is null',
    ),
    '0',
  );
  passed(
    'foreign scopes anonymous access direct receipt writes and incomplete reservation rows cannot forge proof',
  );
  const capacityBefore = snapshot();
  const capacity = run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into public.inventory_locations(organization_id,name,kind) select ${literal(org)},'Capacity store '||n,'warehouse' from generate_series(1,251) n;
    select public.operation_request_context(${literal(org)},${literal(project)});rollback;`);
  const crowded = JSON.parse(
    capacity.split(/\r?\n/).find((line) => line.startsWith('{')),
  );
  assert.equal(crowded.complete, false);
  assert.equal(crowded.can_submit, false);
  assert.equal(crowded.creation, null);
  assert.deepEqual(crowded.sources, []);
  assert.deepEqual(crowded.choices, { stores: [], sites: [], materials: [] });
  assert.equal(typeof crowded.reason, 'string');
  assert.deepEqual(snapshot(), capacityBefore);
  const tooManyItems = create(),
    itemCapacityBefore = snapshot();
  const excess = run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into public.material_issue_request_items(organization_id,project_id,request_id,variant_id,unit,quantity)
     select ${literal(org)},${literal(project)},${literal(tooManyItems.receipt.result.id)},${literal(variant)},'unit '||n,'1' from generate_series(1,100) n;
    select public.operation_request_context(${literal(org)},${literal(project)});rollback;`);
  const incompleteItems = JSON.parse(
    excess.split(/\r?\n/).find((line) => line.startsWith('{')),
  );
  assert.equal(incompleteItems.complete, false);
  assert.deepEqual(incompleteItems.sources, []);
  assert.deepEqual(snapshot(), itemCapacityBefore);
  passed(
    'over-capacity choices or request items are incomplete and never become truncated editable sources',
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^operation_requests_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
