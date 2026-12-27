import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'operation_stock_' + randomUUID().replaceAll('-', '');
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
const schemaDirectory = mkdtempSync(
  join(tmpdir(), 'operation-stock-contract-'),
);
let lockWaits = 0;
let competingCases = 0;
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
  const applicationName = 'stock_' + randomUUID();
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
    lockWaits++;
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
      timeout: verifyCanonical ? 900000 : 300000,
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
        OPERATION_INSPECTION_HARNESS_RUNNING: '1',
        OPERATION_STOCK_HARNESS_RUNNING: '1',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical)
    passed(
      'the complete canonical database regression suite accepts the additive stock migration',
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
    passed('applied stock RPC types match the generated catalog');
  }

  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
    /rollback;\s*$/i,
    '',
  );
  const operations = readFileSync(file('tests/operations.sql'), 'utf8');
  const inventory = readFileSync(
    file('tests/operations-inventory.sql'),
    'utf8',
  );
  const boundary = " perform public.operations_plan(org,'approve'";
  assert.ok(operations.includes(boundary));
  const inventoryBoundary = " payload=jsonb_build_object('project_id'";
  assert.ok(inventory.includes(inventoryBoundary));
  const inventorySetup = inventory
    .slice(0, inventory.indexOf(inventoryBoundary))
    .replace(
      "'received_quantity','6','accepted_quantity','6'",
      "'received_quantity','3','accepted_quantity','3'",
    );
  run(
    execution +
      operations.slice(0, operations.indexOf(boundary)) +
      'end$$;' +
      inventorySetup +
      'end$$;commit;',
  );
  const project = run(
    "select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'",
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb';
  const nullable = (v) => (v === null ? 'null' : literal(v));
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  const { build } = await import('esbuild');
  const bundle = await build({
    stdin: {
      contents:
        "export * as model from './apps/business-app/src/app/dashboard/operations/operation-stock-model';export * as command from './apps/business-app/src/app/dashboard/operations/operation-stock-command';export * as form from './apps/business-app/src/app/dashboard/operations/operation-stock-form';export {parseOperationStockContext} from './apps/business-app/src/app/dashboard/operations/operation-stock-data';",
      resolveDir: process.cwd(),
      sourcefile: 'stock-contract.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    plugins: [
      {
        name: 'isolated-contract',
        setup(build) {
          build.onResolve(
            { filter: /^(server-only|@business-os\/auth\/server)$/ },
            (args) => ({ path: args.path, namespace: 'stub' }),
          );
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export async function pageServices(){throw Error("Unexpected service")}',
          }));
        },
      },
    ],
  });
  const contractFile = join(schemaDirectory, 'contract.mjs');
  writeFileSync(contractFile, bundle.outputFiles[0].text);
  const {
    model,
    command: commands,
    form,
    parseOperationStockContext,
  } = await import(pathToFileURL(contractFile).href);
  const evidence = [];
  const exportEvidence = () => {
    if (process.env.OPERATION_STOCK_EVIDENCE_FILE)
      writeFileSync(
        process.env.OPERATION_STOCK_EVIDENCE_FILE,
        JSON.stringify(evidence),
      );
  };
  let canonicalCommands = 0,
    exactReceipts = 0,
    contexts = 0,
    groups = 0;
  const pass = (label) => {
    groups++;
    passed(label);
  };
  const context = (scope = project, actor = owner) => {
    const transport = json(
      'select public.operation_stock_context(' +
        literal(org) +
        ',' +
        nullable(scope) +
        ')',
      actor,
    );
    const parsed = parseOperationStockContext(transport, org, scope, actor);
    contexts++;
    evidence.push({
      actor,
      organization: org,
      project: scope,
      context: transport,
    });
    exportEvidence();
    return parsed;
  };
  const prepare = (
    operation,
    seed = {},
    scope = project,
    actor = owner,
    existingContext,
  ) => {
    const c = existingContext ?? context(scope, actor);
    assert.equal(c.access.complete, true, c.reason);
    const identity = {
      operation,
      projectId: scope,
      mode: 'creation',
      recordId: randomUUID(),
    };
    const values = form.newOperationStockForm(operation, scope, seed);
    const review = model.reviewOperationStock(c, identity, values);
    const ready = model.operationStockSubmission(identity, values, review);
    return {
      actor,
      organization: org,
      project: scope,
      context: c,
      identity,
      values,
      review,
      ...ready,
      submissionId: randomUUID(),
    };
  };
  const sql = (p, rpc = 'commit') =>
    'select public.operation_stock_' +
    rpc +
    '(' +
    literal(org) +
    ',' +
    nullable(p.project) +
    ',' +
    literal(p.command.operation) +
    ',' +
    value(p.command.target) +
    ',' +
    value(p.command.values) +
    ',' +
    literal(p.submissionId) +
    ')';
  const confirmed = async (p, envelope) => {
    const receipt = {
      ok: true,
      operation: envelope.operation,
      projectId: envelope.project_id,
      submissionId: envelope.submission_id,
      target: envelope.target,
      values: envelope.values,
      result: envelope.result,
    };
    assert.equal(envelope.organization_id, org);
    assert.equal(envelope.actor_id, p.actor);
    assert.equal(
      await model.operationStockReceiptMatches(
        receipt,
        p.command,
        p.submissionId,
        p.source,
      ),
      true,
      'exact SQL stock receipt/source effect',
    );
    assert.equal(
      await model.operationStockReceiptMatches(
        receipt,
        p.command,
        p.submissionId,
      ),
      true,
      'exact SQL lookup receipt',
    );
    canonicalCommands++;
    exactReceipts++;
    evidence.push({ ...p, context: undefined, receipt, envelope });
    exportEvidence();
    return receipt;
  };
  const commit = async (p) => confirmed(p, json(sql(p), p.actor));
  // Isolated rollback fixtures compose targets only from actual returned proof
  // objects. The production TypeScript composer independently checks every
  // resulting original and full receipt after the SQL transaction rolls back.
  const fixtureTargetFunction = `create function pg_temp.stock_fixture_target(c jsonb,op text,raw jsonb) returns jsonb language plpgsql as $$
    declare s jsonb;proof jsonb;balance jsonb;begin
      s=jsonb_build_object('operation',op,'area',null,'task',null,'package',null,'estimateLine',null);
      if op='stock_purchase_receipt' then
        s=s||jsonb_build_object('receipt',(select x->'proof' from jsonb_array_elements(c->'choices'->'receipts')x where x->'proof'->>'id'=raw->>'receipt_item_id'),
          'destination',(select x->'proof' from jsonb_array_elements(c->'choices'->'locations')x where x->'proof'->>'id'=raw->>'destination_location_id'));
      elsif op in ('stock_adjustment','stock_count') then
        select x->'proof' into proof from jsonb_array_elements(c->'choices'->'balances')x where x->'proof'->>'lotId'=raw->>'lot_id' and x->'proof'->>'locationId'=raw->>'source_location_id';
        if proof is null then balance=jsonb_build_object('kind','absent','lotId',raw->'lot_id','locationId',raw->'source_location_id',
          'inventory',(select x->'proof' from jsonb_array_elements(c->'choices'->'balanceInventories')x where x->'proof'->>'id'=raw->>'lot_id'));
        else balance=jsonb_build_object('kind','known','proof',proof);end if;
        s=s||jsonb_build_object('lot',(select x->'proof' from jsonb_array_elements(c->'choices'->'lots')x where x->'proof'->>'id'=raw->>'lot_id'),
          'source',(select x->'proof' from jsonb_array_elements(c->'choices'->'locations')x where x->'proof'->>'id'=raw->>'source_location_id'),'sourceBalance',balance);
      else raise exception 'Unsupported fixture action';end if;
      return jsonb_build_object('transactionId',null,'context',(select x->'context' from jsonb_array_elements(c->'bases')x where x->>'operation'=op),'selection',s);
    end$$;`;
  const replayFixture = async (fixture) => {
    const c = parseOperationStockContext(
      fixture.context,
      org,
      fixture.project,
      owner,
    );
    contexts++;
    evidence.push({
      actor: owner,
      organization: org,
      project: fixture.project,
      context: fixture.context,
      scenario: fixture.scenario,
      diagnostics: fixture.diagnostics,
      rolledBackFixture: true,
    });
    const p = prepare(
      fixture.original.operation,
      fixture.original.values,
      fixture.project,
      owner,
      c,
    );
    assert.deepEqual(p.command, fixture.original);
    p.submissionId = fixture.receipt.submission_id;
    p.scenario = fixture.scenario;
    p.diagnostics = fixture.diagnostics;
    p.rolledBackFixture = true;
    return confirmed(p, fixture.receipt);
  };
  const snapshotTables = [
    'inventory_transactions',
    'inventory_movements',
    'inventory_lots',
    'inventory_lot_costs',
    'inventory_counts',
    'material_issue_requests',
    'material_issue_request_items',
  ];
  const snapshot = () =>
    JSON.parse(
      run(
        'select jsonb_build_object(' +
          snapshotTables
            .map(
              (tab) =>
                literal(tab) +
                ",(select coalesce(jsonb_object_agg(id::text,to_jsonb(x)),'{}') from public." +
                tab +
                ' x where organization_id=' +
                literal(org) +
                ')',
            )
            .join(',') +
          ",'receipts',(select count(*) from private.operation_stock_receipts),'events',(select count(*) from public.project_execution_events),'journal',(select count(*) from private.operation_stock_effects),'sessions',(select count(*) from private.operation_stock_effect_sessions),'resetSessions',(select count(*) from private.operation_stock_reset_sessions),'resetProofs',(select count(*) from private.operation_stock_reset_rows),'numbers',(select coalesce(jsonb_agg(to_jsonb(x) order by kind,year),'[]') from private.finance_sequences x where organization_id=" +
          literal(org) +
          '))',
      ),
    );

  const denied = (p, pattern = /./) => {
    const before = snapshot();
    assert.throws(() => run(auth(sql(p), p.actor)), pattern);
    assert.deepEqual(snapshot(), before);
  };
  const store = run(
    'select id from public.inventory_locations where organization_id=' +
      literal(org) +
      " and name='Central store' order by created_at desc,id limit 1",
  );
  const site = run(
    'select id from public.inventory_locations where organization_id=' +
      literal(org) +
      ' and site_project_id=' +
      literal(project) +
      " and name='Project site' limit 1",
  );
  const createLocation = (name) =>
    run(
      auth(
        'select public.operations_save(' +
          literal(org) +
          ",'inventory_locations'," +
          value({ name, kind: 'warehouse' }) +
          ')',
      ),
    );
  const warehouse = createLocation('Retained stock destination'),
    emptyLocation = createLocation('Retained stock absent pair');
  const initial = context();
  assert.ok(initial.choices.receipts.length > 0);
  const accepted = initial.choices.receipts[0];
  const received = prepare('stock_purchase_receipt', {
    receipt_item_id: accepted.proof.id,
    destination_location_id: store,
    reason: '  Accepted material delivery  ',
  });
  const receivedReceipt = await commit(received),
    lot = receivedReceipt.result.movements[0].lot_id;
  const lotRow = context().choices.lots.find((x) => x.proof.id === lot).body
    .record;
  assert.equal(receivedReceipt.result.effects.privateCostCreated, true);
  assert.equal(JSON.stringify(receivedReceipt).includes('total_cost'), false);
  pass(
    'accepted material receipt creates the exact lot, private proportional cost, immutable transaction, document and movement atomically',
  );
  const adjustment = prepare('stock_adjustment', {
    lot_id: lot,
    source_location_id: store,
    quantity: '100.000000',
    reason: 'Opening reconciled balance',
  });
  await commit(adjustment);
  const transfer = prepare(
    'stock_transfer',
    {
      lot_id: lot,
      source_location_id: store,
      destination_location_id: warehouse,
      quantity: '1.250000',
      reason: ' Company stock transfer ',
    },
    null,
  );
  await commit(transfer);
  pass(
    'project adjustment and actual NULL-company transfer preserve signed exact decimals and company document boundary',
  );
  const request = run(
    auth(
      'select public.operations_issue_request(' +
        literal(org) +
        ",'create'," +
        value({
          project_id: project,
          source_location_id: store,
          destination_location_id: site,
          reason: 'Approved retained issue',
          items: [
            {
              variant_id: lotRow.variant_id,
              unit: lotRow.unit,
              quantity: '30',
            },
          ],
        }) +
        ')',
    ),
  );
  run(
    auth(
      'select public.operations_issue_request(' +
        literal(org) +
        ",'submit'," +
        value({ id: request, version: 1 }) +
        ')',
    ),
  );
  const requestItem = run(
    'select id from public.material_issue_request_items where request_id=' +
      literal(request),
  );
  run(
    auth(
      'select public.operations_issue_request(' +
        literal(org) +
        ",'approve'," +
        value({
          id: request,
          version: 2,
          items: [{ id: requestItem, approved_quantity: '20' }],
        }) +
        ')',
    ),
  );
  const issued = prepare('stock_issue_to_site', {
    lot_id: lot,
    source_location_id: store,
    destination_location_id: site,
    quantity: '10',
    request_item_id: requestItem,
    received_by: '',
    reason: 'Canonical empty receiver delivery',
  });
  const issuedReceipt = await commit(issued),
    issue = issuedReceipt.result.id;
  assert.equal(issuedReceipt.result.record.received_by, '');
  assert.equal(
    run(
      'select status from public.material_issue_requests where id=' +
        literal(request),
    ),
    'partially_issued',
  );
  pass(
    'approved matching issue advances only the parent request and preserves canonical blank receiver independently of the required UI field',
  );
  const returned = prepare('stock_return_from_site', {
    lot_id: lot,
    source_location_id: site,
    destination_location_id: store,
    quantity: '1.000000',
    original_transaction_id: issue,
    reason: 'Unused material return',
  });
  await commit(returned);
  let consumption;
  for (const [operation, quantity] of [
    ['stock_consumption', '1'],
    ['stock_scrap', '0.25'],
    ['stock_damage', '0.125'],
  ]) {
    const p = prepare(operation, {
      lot_id: lot,
      source_location_id: site,
      quantity,
      reason: 'Explicit site stock ' + operation.slice(6),
    });
    const receipt = await commit(p);
    if (operation === 'stock_consumption') consumption = receipt.result.id;
  }
  pass(
    'return, consumption, scrap and damage preserve linked return capacity, site scope and exact canonical movement rows',
  );
  const countSource = context(),
    sourceBalance = countSource.choices.balances.find(
      (x) => x.proof.lotId === lot && x.proof.locationId === store,
    ).body.quantity;
  const count = prepare(
    'stock_count',
    {
      lot_id: lot,
      source_location_id: store,
      physical_quantity: sourceBalance,
      reason: 'Zero difference physical count',
    },
    project,
    owner,
    countSource,
  );
  const counted = await commit(count);
  assert.deepEqual(counted.result.movements, []);
  const reversal = prepare('stock_reversal', {
    original_transaction_id: consumption,
    reason: 'Correct consumption record',
  });
  const reversed = await commit(reversal);
  assert.equal(reversed.result.documentWitness, null);
  pass(
    'zero-delta count records the exact private observation without movements and reversal inherits the original frozen document',
  );
  const sparse = prepare(
    'stock_adjustment',
    {
      lot_id: lot,
      source_location_id: emptyLocation,
      quantity: '2',
      reason: 'First observed stock pair',
    },
    null,
  );
  assert.equal(sparse.source.fragments.sourceBalance.kind, 'absent');
  await commit(sparse);
  const companyCount = prepare(
    'stock_count',
    {
      lot_id: lot,
      source_location_id: emptyLocation,
      physical_quantity: '-0',
      reason: 'Company zero stock observation',
    },
    null,
  );
  const companyCounted = await commit(companyCount);
  assert.equal(companyCounted.result.movements[0].quantity, '-2');
  const companyReverse = prepare(
    'stock_reversal',
    {
      original_transaction_id: companyCounted.result.id,
      reason: 'Reverse company stock count',
    },
    null,
  );
  await commit(companyReverse);
  pass(
    'sparse absence, company adjustment/count/reversal and numeric negative zero retain actual NULL scope and immutable originals',
  );
  const beforeRetry = snapshot();
  const retry = json(sql(received));
  assert.deepEqual(retry, JSON.parse(run(auth(sql(received, 'receipt_read')))));
  assert.deepEqual(snapshot(), beforeRetry);
  assert.equal(retry.result.id, receivedReceipt.result.id);
  const changed = structuredClone(received);
  changed.command.values.reason = 'Changed original reason';
  denied(changed, /original stock command changed/);
  pass(
    'exact retry and independent read-only lookup return only the original receipt; changed payload cannot reuse its canonical key',
  );
  const canonical = (operation, input, scope = project) =>
    run(
      auth(
        'select public.operations_stock(' +
          literal(org) +
          ',' +
          literal(operation) +
          ',' +
          value({
            ...input,
            ...(scope === null ? {} : { project_id: scope }),
            idempotency_key: randomUUID(),
          }) +
          ')',
      ),
    );
  const adjust = (location, quantity, scope = project) =>
    canonical(
      'adjustment',
      {
        lot_id: lot,
        source_location_id: location,
        quantity,
        reason: 'Canonical competing adjustment',
      },
      scope,
    );
  const prepareAdjustment = (
    location = store,
    scope = project,
    quantity = '0.000001',
  ) =>
    prepare(
      'stock_adjustment',
      {
        lot_id: lot,
        source_location_id: location,
        quantity,
        reason: 'Reviewed exact balance adjustment',
      },
      scope,
    );
  const unknown = prepareAdjustment(),
    unknownBefore = snapshot();
  assert.equal(json(sql(unknown, 'receipt_read')), null);
  context();
  assert.deepEqual(snapshot(), unknownBefore);
  const sibling = prepareAdjustment();
  adjust(warehouse, '0.5');
  assert.deepEqual(
    model.reviewOperationStock(context(), sibling.identity, sibling.values),
    sibling.review,
  );
  await commit(sibling);
  pass(
    'source and unknown receipt reads are mutation-free and unrelated stock inserts preserve selected proof independence',
  );
  const uppercase = prepareAdjustment();
  uppercase.values.project_id = uppercase.values.project_id.toUpperCase();
  uppercase.values.lot_id = uppercase.values.lot_id.toUpperCase();
  uppercase.command.values = uppercase.values;
  const uppercaseReceipt = await commit(uppercase);
  assert.equal(uppercaseReceipt.values.project_id, uppercase.values.project_id);
  assert.equal(
    uppercaseReceipt.result.record.movement_date,
    run('select current_date'),
  );
  const unicode = prepare('stock_adjustment', {
    lot_id: lot,
    source_location_id: store,
    quantity: '0.000001',
    reason: '  ' + '😀'.repeat(3000) + '  ',
  });
  await commit(unicode);
  const future = prepare('stock_adjustment', {
    lot_id: lot,
    source_location_id: store,
    quantity: '1',
    reason: 'Future date rejected',
    movement_date: '9999-12-31',
  });
  denied(future, /Invalid movement date/);
  const malformed = prepareAdjustment();
  for (const mutation of [
    (p) => (p.command.values.quantity = '01'),
    (p) => (p.command.values.quantity = '1e1'),
    (p) => (p.command.values.quantity = '0'),
    (p) => (p.command.values.reason = '😀'.repeat(3001)),
    (p) => (p.command.values.extra = 'unretained'),
    (p) => (p.command.target.selection.lot.kind = 'location'),
    (p) =>
      (p.command.target.selection.sourceBalance.proof.locationId = warehouse),
  ]) {
    const bad = structuredClone(malformed);
    bad.submissionId = randomUUID();
    mutation(bad);
    denied(bad);
  }
  pass(
    'blank delivery dates, uppercase raw UUIDs and SQL codepoint reasons preserve canonical semantics while malformed surplus and future inputs roll back',
  );
  let receiver = 'x'.repeat(18500);
  const largeIssue = prepare('stock_issue_to_site', {
    lot_id: lot,
    source_location_id: store,
    destination_location_id: site,
    quantity: '0.01',
    request_item_id: requestItem,
    received_by: receiver,
    reason: 'Large valid delivery envelope',
  });
  assert.ok(
    commands.operationStockJsonbBytes(
      commands.operationStockCanonicalInput(
        largeIssue.command,
        largeIssue.submissionId,
      ),
    ) > 18000,
  );
  const largeIssued = await commit(largeIssue);
  const oversized = prepare('stock_issue_to_site', {
    lot_id: lot,
    source_location_id: store,
    destination_location_id: site,
    quantity: '0.01',
    request_item_id: requestItem,
    received_by: 'receiver',
    reason: 'Oversized delivery envelope',
  });
  oversized.command.values.received_by = 'x'.repeat(20000);
  denied(oversized, /20000 JSONB bytes/);
  const largeReversal = prepare('stock_reversal', {
    original_transaction_id: largeIssued.result.id,
    reason: 'Reverse independently issued quantity',
  });
  const oldVersion = Number(
    run(
      'select version from public.material_issue_requests where id=' +
        literal(request),
    ),
  );
  const reverseIssueReceipt = await commit(largeReversal);
  assert.equal(reverseIssueReceipt.result.effects.requestRefreshed, true);
  assert.equal(
    Number(
      run(
        'select version from public.material_issue_requests where id=' +
          literal(request),
      ),
    ),
    oldVersion + 1,
  );
  assert.equal(reverseIssueReceipt.result.record.received_by, '');
  assert.equal(
    reverseIssueReceipt.result.record.document_snapshot.received_by,
    receiver,
  );
  assert.equal(
    reverseIssueReceipt.result.record.document_snapshot.source,
    'Central store',
  );
  assert.equal(reverseIssueReceipt.result.record.source_location_id, site);
  pass(
    'canonical twenty-thousand-byte admission is separate from raw retention and issue reversal preserves original document labels and receiver while refreshing the parent',
  );
  const staleKnown = prepareAdjustment();
  adjust(store, '1');
  adjust(store, '-1');
  denied(staleKnown, /balance changed/);
  const neverObserved = createLocation('Stock absent ABA fixture');
  const staleAbsent = prepareAdjustment(neverObserved);
  assert.equal(staleAbsent.source.fragments.sourceBalance.kind, 'absent');
  adjust(neverObserved, '1');
  adjust(neverObserved, '-1');
  denied(staleAbsent, /absent stock pair changed/);
  const afterAba = prepareAdjustment(neverObserved);
  assert.equal(afterAba.source.fragments.sourceBalance.kind, 'known');
  assert.equal(
    afterAba.source.fragments.sourceBalance.fragment.body.quantity,
    '0',
  );
  await commit(afterAba);
  const staleLocation = prepareAdjustment();
  const originalLocation = JSON.parse(
    run(
      'select to_jsonb(l) from public.inventory_locations l where id=' +
        literal(store),
    ),
  );
  run(
    'update public.inventory_locations set name=' +
      literal(originalLocation.name + ' changed') +
      ' where id=' +
      literal(store),
  );
  run(
    'update public.inventory_locations set name=' +
      literal(originalLocation.name) +
      ',version=' +
      originalLocation.version +
      ' where id=' +
      literal(store),
  );
  denied(staleLocation, /selected stock reference changed/);
  pass(
    'known balance zero-balance absence and selected label ABA cannot reuse an old proof even after physical values are restored',
  );
  const invalidated = prepareAdjustment();
  run(
    'update private.operation_stock_pairs set version=2147483647 where organization_id=' +
      literal(org) +
      ' and lot_id=' +
      literal(lot) +
      ' and location_id=' +
      literal(store),
  );
  const rollover = prepareAdjustment();
  adjust(store, '0.000001');
  denied(rollover, /balance changed/);
  denied(invalidated, /balance changed/);
  assert.equal(
    run(
      'select version from private.operation_stock_pairs where organization_id=' +
        literal(org) +
        ' and lot_id=' +
        literal(lot) +
        ' and location_id=' +
        literal(store),
    ),
    '1',
  );
  pass(
    'private pair epoch rollover changes the generation without losing existing immutable receipt recovery',
  );
  const rollbackTarget = prepareAdjustment(),
    rollbackBefore = snapshot();
  run(
    "create function public.test_stock_receipt_failure() returns trigger language plpgsql as $$begin raise exception 'fixture completion failure' using errcode='40001';end$$;create trigger zz_stock_receipt_failure before update on private.operation_stock_receipts for each row execute function public.test_stock_receipt_failure()",
  );
  denied(rollbackTarget, /fixture completion failure/);
  assert.deepEqual(snapshot(), rollbackBefore);
  run(
    'drop trigger zz_stock_receipt_failure on private.operation_stock_receipts;drop function public.test_stock_receipt_failure()',
  );
  await commit(rollbackTarget);
  pass(
    'receipt completion failure rolls back the transaction movements private effects numbering and original reservation together',
  );
  const corrupt = prepareAdjustment();
  run(
    "create function public.test_stock_move_corruption() returns trigger language plpgsql as $$begin new.quantity='0.123456';return new;end$$;create trigger zz_stock_move_corruption before insert on public.inventory_movements for each row execute function public.test_stock_move_corruption()",
  );
  denied(corrupt, /exact stock movement row/);
  run(
    'drop trigger zz_stock_move_corruption on public.inventory_movements;drop function public.test_stock_move_corruption()',
  );
  const extra = prepareAdjustment();
  run(
    'create function public.test_stock_extra_private() returns trigger language plpgsql as $$begin insert into public.inventory_counts(organization_id,location_id,lot_id,system_quantity,physical_quantity,transaction_id,reason) values(new.organization_id,new.source_location_id,' +
      literal(lot) +
      ",'0','0',new.id,'Unexpected private fixture');return new;end$$;create trigger zz_stock_extra_private after insert on public.inventory_transactions for each row execute function public.test_stock_extra_private()",
  );
  denied(extra, /unexpected public or private effect/);
  run(
    'drop trigger zz_stock_extra_private on public.inventory_transactions;drop function public.test_stock_extra_private()',
  );
  const corruptCount = prepare('stock_count', {
    lot_id: lot,
    source_location_id: store,
    physical_quantity: '1',
    reason: 'Exact private count test',
  });
  run(
    "create function public.test_stock_count_corruption() returns trigger language plpgsql as $$begin new.physical_quantity='2';return new;end$$;create trigger zz_stock_count_corruption before insert on public.inventory_counts for each row execute function public.test_stock_count_corruption()",
  );
  denied(corruptCount, /exact private stock count/);
  run(
    'drop trigger zz_stock_count_corruption on public.inventory_counts;drop function public.test_stock_count_corruption()',
  );
  pass(
    'unexpected movement fields additional private effects and changed count observations cannot produce a synthetic successful receipt',
  );
  const gucOriginal = prepareAdjustment(),
    priorGuc = randomUUID();
  const gucEnvelope = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';set local role authenticated;create temporary table stock_guc_receipt(payload jsonb) on commit drop;set local business_os.operation_stock_effect=' +
        literal(priorGuc) +
        ';insert into stock_guc_receipt ' +
        sql(gucOriginal) +
        ";reset role;do $$begin if current_setting('business_os.operation_stock_effect',true)<>" +
        literal(priorGuc) +
        " then raise exception 'Caller local context not restored';end if;if exists(select 1 from private.operation_stock_effect_sessions) or exists(select 1 from private.operation_stock_effects) then raise exception 'Ephemeral effects leaked';end if;end$$;select payload from stock_guc_receipt;commit;",
    ),
  );
  await confirmed(gucOriginal, gucEnvelope);
  assert.throws(
    () =>
      run(
        auth(
          'insert into private.operation_stock_effect_sessions(transaction_id,organization_id,actor_id,submission_id) values(txid_current(),' +
            literal(org) +
            ',' +
            literal(owner) +
            ',' +
            literal(randomUUID()) +
            ')',
        ),
      ),
    /permission denied/,
  );
  const nested = prepareAdjustment(),
    nestedBefore = snapshot();
  assert.throws(
    () =>
      run(
        'begin;set local request.jwt.claim.sub=' +
          literal(owner) +
          ';insert into private.operation_stock_effect_sessions(transaction_id,organization_id,actor_id,submission_id) values(txid_current(),' +
          literal(org) +
          ',' +
          literal(owner) +
          ',' +
          literal(randomUUID()) +
          ');set local role authenticated;' +
          sql(nested) +
          ';commit;',
      ),
    /Nested canonical stock delivery/,
  );
  assert.deepEqual(snapshot(), nestedBefore);
  run(
    "create function public.test_stock_journal_tamper() returns trigger language plpgsql as $$begin perform set_config('business_os.operation_stock_effect',gen_random_uuid()::text,true);return new;end$$;create trigger test_stock_journal_tamper before insert on public.inventory_transactions for each row execute function public.test_stock_journal_tamper()",
  );
  denied(nested, /effect session changed/);
  run(
    "create or replace function public.test_stock_journal_tamper() returns trigger language plpgsql as $$begin perform set_config('business_os.operation_stock_effect','',true);return new;end$$",
  );
  denied(nested, /effect session changed/);
  run(
    'drop trigger test_stock_journal_tamper on public.inventory_transactions;drop function public.test_stock_journal_tamper()',
  );
  pass(
    'private effect sessions bind exact transaction actor company and submission reject nested or altered journals and restore arbitrary caller GUC context',
  );
  const boundedBefore = snapshot();
  const journalBounds = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        `;create temporary table stock_journal_bounds(payload jsonb) on commit drop;
    do $bounds$ declare n uuid;observed integer;body jsonb;effect jsonb;row_value public.inventory_transactions;budget integer=8388608;size_before bigint;new_id uuid=gen_random_uuid();overflow boolean=false;
    begin
      insert into private.operation_stock_effect_sessions(transaction_id,organization_id,actor_id,submission_id) values(txid_current(),` +
        literal(org) +
        ',' +
        literal(owner) +
        `,gen_random_uuid()) returning nonce into n;
      perform set_config('business_os.operation_stock_effect',n::text,true);
      for i in 1..520 loop update public.material_issue_requests set reason=reason where id=` +
        literal(request) +
        `;end loop;
      select effects into observed from private.operation_stock_effect_sessions where nonce=n;
      if observed<>520 or (select count(*) from private.operation_stock_effects where nonce=n)<>520 then raise exception 'Full bounded journal lost rows';end if;
      begin update public.material_issue_requests set reason=reason where id=` +
        literal(request) +
        `;exception when serialization_failure then overflow=true;end;
      if not overflow or (select effects from private.operation_stock_effect_sessions where nonce=n)<>520 then raise exception 'Row journal limit failed closed';end if;
      delete from private.operation_stock_effect_sessions where nonce=n;
      insert into private.operation_stock_effect_sessions(transaction_id,organization_id,actor_id,submission_id) values(txid_current(),` +
        literal(org) +
        ',' +
        literal(owner) +
        `,gen_random_uuid()) returning nonce into n;
      perform set_config('business_os.operation_stock_effect',n::text,true);
      select to_jsonb(t) into body from public.inventory_transactions t where id=` +
        literal(receivedReceipt.result.id) +
        `;
      body=body||jsonb_build_object('id',new_id,'number','JOURNAL-BYTE-FIXTURE','idempotency_key',gen_random_uuid(),'kind','adjustment','source_location_id',` +
        literal(store) +
        `,'destination_location_id',null,'request_item_id',null,'original_transaction_id',null,'created_by',` +
        literal(owner) +
        `,'created_at',now(),'updated_at',now(),'document_snapshot',body->'document_snapshot'||jsonb_build_object('fixturePadding',''));
      row_value=jsonb_populate_record(null::public.inventory_transactions,body);
      effect=jsonb_build_object('table','inventory_transactions','operation','INSERT','id',new_id,'before',null,'after',to_jsonb(row_value));
      size_before=octet_length(effect::text);
      body=jsonb_set(body,'{document_snapshot,fixturePadding}',to_jsonb(repeat('x',budget-size_before::integer)));
      insert into public.inventory_transactions select (jsonb_populate_record(null::public.inventory_transactions,body)).*;
      if (select bytes from private.operation_stock_effect_sessions where nonce=n)<>budget then raise exception 'Exact journal byte boundary not exercised';end if;
      overflow=false;begin update public.material_issue_requests set reason=reason where id=` +
        literal(request) +
        `;exception when serialization_failure then overflow=true;end;
      if not overflow or (select bytes from private.operation_stock_effect_sessions where nonce=n)<>budget then raise exception 'Byte journal limit failed closed';end if;
      insert into stock_journal_bounds values(jsonb_build_object('effectLimit',observed,'byteLimit',budget,'overflowHeld',overflow));
    end$bounds$;select payload from stock_journal_bounds;rollback;`,
    ),
  );
  assert.deepEqual(journalBounds, {
    effectLimit: 520,
    byteLimit: 8388608,
    overflowHeld: true,
  });
  assert.deepEqual(snapshot(), boundedBefore);
  evidence.push({
    scenario: 'bounded_private_journal',
    actor: owner,
    organization: org,
    project,
    diagnostics: journalBounds,
    rolledBackFixture: true,
  });
  exportEvidence();
  pass(
    'the exact 520-effect and eight-MiB private journal boundaries retain all entries and reject overflow atomically without whole-tenant materialization',
  );
  const integrityBefore = snapshot();
  assert.throws(
    () =>
      run(
        "begin;insert into public.inventory_movements select (jsonb_populate_record(null::public.inventory_movements,to_jsonb(m)||jsonb_build_object('id',gen_random_uuid()))).* from public.inventory_movements m where transaction_id=" +
          literal(receivedReceipt.result.id) +
          ' limit 1;commit;',
      ),
    /duplicate key value violates unique constraint/,
  );
  assert.deepEqual(snapshot(), integrityBefore);
  for (const [claim, journalOrg, pattern] of [
    [randomUUID(), org, /Unexpected stock effect authority/],
    [
      owner,
      run(
        'select id from public.organizations where id<>' +
          literal(org) +
          ' order by id limit 1',
      ),
      /Unexpected cross-company stock effect/,
    ],
  ]) {
    assert.throws(
      () =>
        run(
          'begin;set local request.jwt.claim.sub=' +
            literal(claim) +
            ';with s as(insert into private.operation_stock_effect_sessions(transaction_id,organization_id,actor_id,submission_id) values(txid_current(),' +
            literal(journalOrg) +
            ',' +
            literal(owner) +
            ",gen_random_uuid()) returning nonce) select set_config('business_os.operation_stock_effect',nonce::text,true) from s;update public.material_issue_requests set reason=reason where id=" +
            literal(request) +
            ';commit;',
        ),
      pattern,
    );
    assert.deepEqual(snapshot(), integrityBefore);
  }
  const repeated = prepareAdjustment();
  run(
    'create function public.test_stock_repeated_effect() returns trigger language plpgsql as $$begin update public.material_issue_requests set reason=reason where id=' +
      literal(request) +
      ';update public.material_issue_requests set reason=reason where id=' +
      literal(request) +
      ';return new;end$$;create trigger test_stock_repeated_effect after insert on public.inventory_transactions for each row execute function public.test_stock_repeated_effect()',
  );
  denied(repeated, /unexpected public or private effect/);
  run(
    'drop trigger test_stock_repeated_effect on public.inventory_transactions;drop function public.test_stock_repeated_effect()',
  );
  run(
    'create function public.test_stock_deferred_effect() returns trigger language plpgsql as $$begin update public.material_issue_requests set reason=reason where id=' +
      literal(request) +
      ';return new;end$$;create constraint trigger test_stock_deferred_effect after insert on public.inventory_transactions deferrable initially deferred for each row execute function public.test_stock_deferred_effect()',
  );
  denied(
    repeated,
    /Deferred stock effects require explicit canonical verification/,
  );
  run(
    'drop trigger test_stock_deferred_effect on public.inventory_transactions;drop function public.test_stock_deferred_effect()',
  );
  run(
    "create function public.test_stock_deferred_failure() returns trigger language plpgsql as $$begin raise exception 'Deferred fixture failure' using errcode='40001';end$$;create constraint trigger test_stock_deferred_failure after update on private.operation_stock_receipts deferrable initially deferred for each row execute function public.test_stock_deferred_failure()",
  );
  denied(repeated, /Deferred fixture failure/);
  run(
    'drop trigger test_stock_deferred_failure on private.operation_stock_receipts;drop function public.test_stock_deferred_failure()',
  );
  pass(
    'physical movement pair uniqueness actor and tenant journal bindings repeated effects and deferred failures preserve the complete atomic acknowledgment boundary',
  );
  const draftRequest = run(
    auth(
      'select public.operations_issue_request(' +
        literal(org) +
        ",'create'," +
        value({
          project_id: project,
          source_location_id: store,
          destination_location_id: site,
          reason: 'Unexpected delete guard fixture',
          items: [
            { variant_id: lotRow.variant_id, unit: lotRow.unit, quantity: '1' },
          ],
        }) +
        ')',
    ),
  );
  const draftItem = run(
    'select id from public.material_issue_request_items where request_id=' +
      literal(draftRequest),
  );
  run(
    'create function public.test_stock_delete_effect() returns trigger language plpgsql as $$begin delete from public.material_issue_request_items where id=' +
      literal(draftItem) +
      ';return new;end$$;create trigger test_stock_delete_effect after insert on public.inventory_transactions for each row execute function public.test_stock_delete_effect()',
  );
  denied(prepareAdjustment(), /unexpected public or private effect/);
  run(
    'drop trigger test_stock_delete_effect on public.inventory_transactions;drop function public.test_stock_delete_effect()',
  );
  const foreignKey = prepareAdjustment();
  const foreignCanonical = commands.operationStockCanonicalInput(
    foreignKey.command,
    foreignKey.submissionId,
  );
  run(
    auth(
      'select public.operations_stock(' +
        literal(org) +
        ",'adjustment'," +
        value(foreignCanonical) +
        ')',
    ),
  );
  denied(foreignKey, /canonical stock key belongs to a different original/);
  assert.equal(json(sql(foreignKey, 'receipt_read')), null);
  const zeroLocation = JSON.parse(
    run(
      'select to_jsonb(l) from public.inventory_locations l where id=' +
        literal(store),
    ),
  );
  run(
    auth(
      'select public.operations_save(' +
        literal(org) +
        ",'inventory_locations'," +
        value({ id: store, version: zeroLocation.version, active: false }) +
        ')',
    ),
  );
  const zeroReversal = prepare('stock_reversal', {
    original_transaction_id: counted.result.id,
    reason: 'Reverse zero count without location movements',
  });
  assert.deepEqual(zeroReversal.source.fragments.original.body.locations, []);
  const zeroReversed = await commit(zeroReversal);
  assert.deepEqual(zeroReversed.result.movements, []);
  const inactiveVersion = Number(
    run(
      'select version from public.inventory_locations where id=' +
        literal(store),
    ),
  );
  run(
    auth(
      'select public.operations_save(' +
        literal(org) +
        ",'inventory_locations'," +
        value({ id: store, version: inactiveVersion, active: true }) +
        ')',
    ),
  );
  pass(
    'unexpected deletes and foreign legacy keys cannot be adopted while a zero-movement count reversal preserves canonical inactive-location eligibility',
  );
  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = randomUUID();
  run(
    'begin;insert into auth.users(id,email) values(' +
      literal(member) +
      ",'retained-stock@example.test');insert into public.organization_memberships(organization_id,user_id,status) values(" +
      literal(org) +
      ',' +
      literal(member) +
      ",'active');insert into public.roles(id,organization_id,key,name) values(" +
      literal(memberRole) +
      ',' +
      literal(org) +
      ",'retained_stock','Retained stock');insert into public.role_permissions(organization_id,role_id,permission_id) select " +
      literal(org) +
      ',' +
      literal(memberRole) +
      ",id from public.permissions where key in ('inventory.view','inventory.consume','inventory.count','inventory.adjust');insert into public.membership_roles(organization_id,membership_id,role_id) select " +
      literal(org) +
      ',id,' +
      literal(memberRole) +
      ' from public.organization_memberships where organization_id=' +
      literal(org) +
      ' and user_id=' +
      literal(member) +
      ';insert into public.project_execution_members(organization_id,project_id,user_id) values(' +
      literal(org) +
      ',' +
      literal(project) +
      ',' +
      literal(member) +
      ');commit;',
  );
  const grants = (keys, enabled) =>
    enabled
      ? 'insert into public.role_permissions(organization_id,role_id,permission_id) select ' +
        literal(org) +
        ',' +
        literal(memberRole) +
        ',id from public.permissions where key in (' +
        keys.map(literal).join(',') +
        ') on conflict do nothing'
      : 'delete from public.role_permissions where role_id=' +
        literal(memberRole) +
        ' and permission_id in(select id from public.permissions where key in (' +
        keys.map(literal).join(',') +
        '))';
  const memberContext = context(project, member);
  assert.equal(memberContext.choices.receipts, null);
  assert.equal(memberContext.choices.requestItems, null);
  assert.equal(memberContext.choices.areas, null);
  assert.equal(memberContext.choices.packages, null);
  assert.equal(memberContext.choices.tasks, null);
  assert.ok(
    memberContext.choices.locations.every(
      (x) => x.body.record.site_project_id === project,
    ),
  );
  assert.equal(
    memberContext.choices.lots.some((x) => x.proof.id === lot),
    true,
  );
  assert.equal(
    run(auth('select count(*) from public.inventory_lot_costs', member)),
    '0',
  );
  assert.equal(
    run(auth('select count(*) from public.inventory_counts', member)),
    '0',
  );
  const memberSave = prepare(
    'stock_consumption',
    {
      lot_id: lot,
      source_location_id: site,
      quantity: '0.000001',
      reason: 'Member site usage',
    },
    project,
    member,
  );
  const memberReceipt = await commit(memberSave),
    memberPending = prepare(
      'stock_consumption',
      {
        lot_id: lot,
        source_location_id: site,
        quantity: '0.000001',
        reason: 'Held member usage',
      },
      project,
      member,
    );
  run(
    grants(['inventory.consume', 'inventory.count', 'inventory.adjust'], false),
  );
  assert.equal(context(project, member).access.submit, false);
  const heldBefore = snapshot();
  assert.equal(
    json(sql(memberSave, 'receipt_read'), member).result.id,
    memberReceipt.result.id,
  );
  assert.equal(
    json(sql(memberSave), member).result.id,
    memberReceipt.result.id,
  );
  assert.deepEqual(snapshot(), heldBefore);
  denied(memberPending, /authority changed|permission/);
  run(grants(['inventory.view'], false));
  assert.throws(
    () => run(auth(sql(memberSave, 'receipt_read'), member)),
    /Inventory scope unavailable/,
  );
  run(
    grants(
      [
        'inventory.view',
        'inventory.consume',
        'inventory.count',
        'inventory.adjust',
      ],
      true,
    ),
  );
  assert.equal(json(sql(memberSave, 'receipt_read')), null);
  assert.throws(
    () =>
      run(
        auth(
          'select public.operation_stock_context(' + literal(org) + ',null)',
          member,
        ),
      ),
    /Inventory scope unavailable/,
  );
  pass(
    'current independent inventory read recovers only the original actor after write loss while company locations private costs counts and reference directories preserve actual RLS',
  );
  const ownerDocument = context();
  const memberDocument = context(project, member);
  assert.equal(JSON.stringify(memberDocument).includes('Fixture actor'), false);
  const countWithoutAdjust = prepare(
    'stock_count',
    {
      lot_id: lot,
      source_location_id: site,
      physical_quantity: memberDocument.choices.balances.find(
        (x) => x.proof.lotId === lot && x.proof.locationId === site,
      ).body.quantity,
      reason: 'Count requires both grants',
    },
    project,
    member,
    memberDocument,
  );
  run(grants(['inventory.adjust'], false));
  denied(countWithoutAdjust, /authority changed|permission/);
  run(grants(['inventory.adjust'], true));
  assert.equal(ownerDocument.projectId, project);
  pass(
    'count action requires both count and adjustment authority without exposing restricted count rows or hidden document inputs before acknowledgment',
  );
  const sameOriginal = prepareAdjustment(),
    first = session(sql(sameOriginal), 'same original first', owner, true);
  await first.ready();
  assert.equal(json(sql(sameOriginal, 'receipt_read')), null);
  const second = session(sql(sameOriginal), 'same original waiter');
  await waiting(second, first);
  first.finish('commit');
  const firstResult = await first.done,
    secondResult = await second.done;
  assert.equal(firstResult.code, 0, firstResult.error);
  assert.equal(secondResult.code, 0, secondResult.error);
  const concurrentEnvelope = JSON.parse(secondResult.output);
  await confirmed(sameOriginal, concurrentEnvelope);
  assert.equal(
    run(
      'select count(*) from public.inventory_transactions where idempotency_key=' +
        literal(sameOriginal.submissionId),
    ),
    '1',
  );
  competingCases++;
  pass(
    'same-original concurrent deliveries share one exact canonical effect and read-only lookup remains nonblocking before commit',
  );
  const conflict = prepareAdjustment(),
    conflicting = structuredClone(conflict);
  conflicting.command.values.reason = 'Changed waiting original';
  const conflictFirst = session(
    sql(conflict),
    'different original first',
    owner,
    true,
  );
  await conflictFirst.ready();
  const conflictSecond = session(sql(conflicting), 'different original waiter');
  await waiting(conflictSecond, conflictFirst);
  conflictFirst.finish('commit');
  assert.equal((await conflictFirst.done).code, 0);
  const conflictResult = await conflictSecond.done;
  assert.notEqual(conflictResult.code, 0);
  assert.match(conflictResult.error, /original stock command changed/);
  competingCases++;
  const rollback = prepareAdjustment(),
    rollbackFirst = session(sql(rollback), 'rolled back first', owner, true);
  await rollbackFirst.ready();
  const rollbackSecond = session(sql(rollback), 'rollback waiting original');
  await waiting(rollbackSecond, rollbackFirst);
  rollbackFirst.finish('rollback');
  assert.equal((await rollbackFirst.done).code, 0);
  const rollbackResult = await rollbackSecond.done;
  assert.equal(rollbackResult.code, 0, rollbackResult.error);
  await confirmed(rollback, JSON.parse(rollbackResult.output));
  competingCases++;
  pass(
    'concurrent identity substitution is rejected and a rolled-back first delivery leaves no phantom original reservation',
  );
  for (const [label, holderSql, shouldCommit] of [
    [
      'selected canonical balance',
      'select public.operations_stock(' +
        literal(org) +
        ",'adjustment'," +
        value({
          project_id: project,
          lot_id: lot,
          source_location_id: store,
          quantity: '0.000001',
          reason: 'Concurrent selected balance',
          idempotency_key: randomUUID(),
        }) +
        ')',
      false,
    ],
    [
      'unrelated canonical balance',
      'select public.operations_stock(' +
        literal(org) +
        ",'adjustment'," +
        value({
          project_id: project,
          lot_id: lot,
          source_location_id: warehouse,
          quantity: '0.000001',
          reason: 'Concurrent other balance',
          idempotency_key: randomUUID(),
        }) +
        ')',
      true,
    ],
    [
      'selected location',
      'select public.operations_save(' +
        literal(org) +
        ",'inventory_locations'," +
        value({
          id: store,
          version: Number(
            run(
              'select version from public.inventory_locations where id=' +
                literal(store),
            ),
          ),
          name: 'Central store',
          notes: 'Canonical concurrent location',
        }) +
        ')',
      false,
    ],
    [
      'current actor permission',
      'reset role;select 1 from public.organizations where id=' +
        literal(org) +
        ' for update;update public.organization_memberships set updated_at=now() where organization_id=' +
        literal(org) +
        ' and user_id=' +
        literal(owner),
      false,
    ],
    [
      'document actor label',
      'reset role;select 1 from public.organizations where id=' +
        literal(org) +
        ' for update;update public.profiles set full_name=full_name where id=' +
        literal(owner),
      true,
    ],
  ]) {
    const p = prepareAdjustment(),
      holder = session(holderSql, label, owner, true);
    await holder.ready();
    const waiter = session(sql(p), label + ' retained waiter');
    await waiting(waiter, holder);
    holder.finish('commit');
    const held = await holder.done;
    assert.equal(held.code, 0, held.error);
    const outcome = await waiter.done;
    if (shouldCommit) {
      assert.equal(outcome.code, 0, outcome.error);
      await confirmed(p, JSON.parse(outcome.output));
    } else {
      assert.notEqual(outcome.code, 0);
      assert.match(outcome.error, /changed/);
    }
    competingCases++;
  }
  pass(
    'canonical balance location and permission writers serialize with retained changes while unrelated movement and unchanged document inputs preserve selected originals',
  );
  for (const [label, lock] of [
    [
      'location',
      'select 1 from public.inventory_locations where id=' +
        literal(store) +
        ' for update',
    ],
    [
      'lot',
      'select 1 from public.inventory_lots where id=' +
        literal(lot) +
        ' for update',
    ],
    [
      'actor profile',
      'select 1 from public.profiles where id=' +
        literal(owner) +
        ' for update',
    ],
    [
      'document branding',
      'select 1 from public.organization_quotation_settings where organization_id=' +
        literal(org) +
        ' for update',
    ],
  ]) {
    const p = prepareAdjustment(),
      holder = session('reset role;' + lock, label + ' row first', owner, true);
    await holder.ready();
    const waiter = session(sql(p), label + ' nowait retained');
    const outcome = await waiter.done;
    assert.notEqual(outcome.code, 0);
    assert.match(outcome.error, /changing/);
    holder.finish('rollback');
    assert.equal((await holder.done).code, 0);
    competingCases++;
  }
  pass(
    'legacy row-first location lot profile and branding inversions hold the retained original safely without deadlock',
  );
  const competingOriginals = async (label, a, b) => {
    const holder = session(sql(a), label + ' first', a.actor, true);
    await holder.ready();
    const waiter = session(sql(b), label + ' second', b.actor);
    await waiting(waiter, holder);
    holder.finish('commit');
    const won = await holder.done,
      lost = await waiter.done;
    assert.equal(won.code, 0, won.error);
    assert.notEqual(lost.code, 0);
    assert.match(lost.error, /changed|already|unavailable/i);
    await confirmed(a, JSON.parse(won.output.split(/\r?\n/)[0]));
    assert.equal(json(sql(b, 'receipt_read'), b.actor), null);
    competingCases++;
  };
  await competingOriginals(
    'same selected pair independent originals',
    prepareAdjustment(),
    prepareAdjustment(),
  );
  const newPair = createLocation('Competing never observed pair');
  await competingOriginals(
    'sparse first-pair seals',
    prepareAdjustment(newPair),
    prepareAdjustment(newPair),
  );
  const issueSeed = {
    lot_id: lot,
    source_location_id: store,
    destination_location_id: site,
    quantity: '0.000001',
    request_item_id: requestItem,
    received_by: 'Site lead',
    reason: 'Competing approved request',
  };
  await competingOriginals(
    'same approved request item',
    prepare('stock_issue_to_site', issueSeed),
    prepare('stock_issue_to_site', issueSeed),
  );
  const returnSeed = {
    lot_id: lot,
    source_location_id: site,
    destination_location_id: store,
    quantity: '0.000001',
    original_transaction_id: issue,
    reason: 'Competing linked return',
  };
  await competingOriginals(
    'linked return source',
    prepare('stock_return_from_site', returnSeed),
    prepare('stock_return_from_site', returnSeed),
  );
  const reversible = await commit(prepareAdjustment());
  await competingOriginals(
    'one immutable original reversal',
    prepare('stock_reversal', {
      original_transaction_id: reversible.result.id,
      reason: 'First reviewed correction',
    }),
    prepare('stock_reversal', {
      original_transaction_id: reversible.result.id,
      reason: 'Second reviewed correction',
    }),
  );
  pass(
    'independent retained identities still serialize selected balance sparse first-pair request return and reversal eligibility without duplicate effects',
  );
  const receiptParent = JSON.parse(
    run(
      "select jsonb_build_object('po',po_id,'line',po_item_id) from public.goods_receipt_items where id=" +
        literal(accepted.proof.id),
    ),
  );
  const secondReceipt = run(
    auth(
      'select public.execution_receipt_record(' +
        literal(org) +
        ',' +
        value({
          po_id: receiptParent.po,
          idempotency_key: randomUUID(),
          items: [
            {
              po_item_id: receiptParent.line,
              received_quantity: '3',
              accepted_quantity: '3',
              rejected_quantity: '0',
            },
          ],
        }) +
        ')',
    ),
  );
  const nextReceiptItem = run(
    'select id from public.goods_receipt_items where receipt_id=' +
      literal(secondReceipt),
  );
  const purchaseSeed = {
    receipt_item_id: nextReceiptItem,
    destination_location_id: store,
    reason: 'Second accepted partial delivery',
  };
  const costGuard = prepare('stock_purchase_receipt', purchaseSeed);
  run(
    'create function public.test_stock_cost_corruption() returns trigger language plpgsql as $$begin new.total_cost=trim_scale(new.total_cost::numeric+1)::text;return new;end$$;create trigger test_stock_cost_corruption before insert on public.inventory_lot_costs for each row execute function public.test_stock_cost_corruption()',
  );
  denied(costGuard, /exact private inventory cost basis/);
  run(
    'drop trigger test_stock_cost_corruption on public.inventory_lot_costs;drop function public.test_stock_cost_corruption()',
  );
  for (const [label, lock, p] of [
    [
      'receipt item',
      'select 1 from public.goods_receipt_items where id=' +
        literal(nextReceiptItem) +
        ' for update',
      prepare('stock_purchase_receipt', purchaseSeed),
    ],
    [
      'purchase cost',
      'select 1 from public.purchase_order_item_costs where item_id=' +
        literal(receiptParent.line) +
        ' for update',
      prepare('stock_purchase_receipt', purchaseSeed),
    ],
    [
      'purchase contract',
      'select 1 from public.contracts where id=(select contract_id from public.goods_receipts where id=' +
        literal(secondReceipt) +
        ') for update',
      prepare('stock_purchase_receipt', purchaseSeed),
    ],
    [
      'request header',
      'select 1 from public.material_issue_requests where id=' +
        literal(request) +
        ' for update',
      prepare('stock_issue_to_site', issueSeed),
    ],
    [
      'request item',
      'select 1 from public.material_issue_request_items where id=' +
        literal(requestItem) +
        ' for update',
      prepare('stock_issue_to_site', issueSeed),
    ],
    [
      'return parent',
      'select 1 from public.inventory_transactions where id=' +
        literal(issue) +
        ' for update',
      prepare('stock_return_from_site', returnSeed),
    ],
  ]) {
    const holder = session(
      'reset role;' + lock,
      label + ' inversion',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(sql(p), label + ' held original');
    const outcome = await waiter.done;
    assert.notEqual(outcome.code, 0);
    assert.match(outcome.error, /changing/);
    holder.finish('rollback');
    assert.equal((await holder.done).code, 0);
    competingCases++;
  }
  await competingOriginals(
    'one accepted receipt posting',
    prepare('stock_purchase_receipt', purchaseSeed),
    prepare('stock_purchase_receipt', purchaseSeed),
  );
  pass(
    'receipt posting private cost basis and linked request return parents retain exact effects through canonical and row-first procurement races',
  );
  const companyZeroContext = context(null);
  const companyZeroBalance = companyZeroContext.choices.balances.find(
    (x) => x.proof.lotId === lot && x.proof.locationId === emptyLocation,
  ).body.quantity;
  const companyZeroCount = await commit(
    prepare(
      'stock_count',
      {
        lot_id: lot,
        source_location_id: emptyLocation,
        physical_quantity: companyZeroBalance,
        reason: 'Company zero-delta reset ancestry',
      },
      null,
      owner,
      companyZeroContext,
    ),
  );
  assert.deepEqual(companyZeroCount.result.movements, []);
  const companyZeroReversal = await commit(
    prepare(
      'stock_reversal',
      {
        original_transaction_id: companyZeroCount.result.id,
        reason: 'Company zero-count correction ancestry',
      },
      null,
    ),
  );
  assert.deepEqual(companyZeroReversal.result.movements, []);
  const scopeBefore = snapshot(),
    scopeOriginal = prepareAdjustment();
  const capacity = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';insert into public.inventory_locations(organization_id,name,kind) select ' +
        literal(org) +
        ",'Stock capacity '||g,'warehouse' from generate_series(1,501)g;select public.operation_stock_context(" +
        literal(org) +
        ',' +
        literal(project) +
        ');rollback;',
    ),
  );
  const incomplete = parseOperationStockContext(capacity, org, project, owner);
  assert.equal(incomplete.access.complete, false);
  assert.equal(incomplete.access.submit, false);
  assert.deepEqual(incomplete.bases, []);
  assert.ok(Object.values(incomplete.choices).every((x) => x === null));
  contexts++;
  evidence.push({
    actor: owner,
    organization: org,
    project,
    context: capacity,
    scenario: 'complete_choice_capacity',
    rolledBackFixture: true,
  });
  exportEvidence();
  assert.deepEqual(snapshot(), scopeBefore);
  const whileOverCapacity = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';insert into public.inventory_locations(organization_id,name,kind) select ' +
        literal(org) +
        ",'Stock later capacity '||g,'warehouse' from generate_series(1,501)g;" +
        sql(scopeOriginal) +
        ';rollback;',
    ),
  );
  await confirmed(
    {
      ...scopeOriginal,
      scenario: 'selected_original_with_unrelated_choice_overflow',
      rolledBackFixture: true,
    },
    whileOverCapacity,
  );
  assert.deepEqual(snapshot(), scopeBefore);
  pass(
    'complete selector caps fail closed without truncated or empty grants while previously reviewed unchanged selected originals remain deliverable',
  );
  const nearBudget = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';' +
        fixtureTargetFunction +
        `create temporary table stock_budget_evidence(payload jsonb) on commit drop;
    do $budget$ declare big_project uuid;big_location uuid;c jsonb;target jsonb;raw jsonb;receipt jsonb;submission uuid=gen_random_uuid();begin
      insert into public.projects(organization_id,customer_id,name,code,assigned_user_id) select ` +
        literal(org) +
        `,customer_id,'Near-budget retained stock','NEAR-BUDGET-STOCK',` +
        literal(owner) +
        ` from public.projects where id=` +
        literal(project) +
        ` returning id into big_project;
      insert into public.inventory_locations(organization_id,name,kind,site_project_id) values(` +
        literal(org) +
        `,repeat(' ',940000)||'Padded stock location','project_site',big_project) returning id into big_location;
      c=public.operation_stock_context(` +
        literal(org) +
        `,big_project);
      if c->'access'->'complete' is distinct from 'true'::jsonb or octet_length(c::text)<=900000 or octet_length(c::text)>1048576 then raise exception 'Near-budget stock source must be complete: % bytes, %',octet_length(c::text),c->>'reason';end if;
      raw=jsonb_build_object('project_id',big_project,'lot_id',` +
        literal(lot) +
        `,'source_location_id',big_location,'quantity','0.000001','reason','Historical location padding','movement_date','','area_id','','task_id','','work_package_id','','estimate_line_id','');
      target=pg_temp.stock_fixture_target(c,'stock_adjustment',raw);receipt=public.operation_stock_commit(` +
        literal(org) +
        `,big_project,'stock_adjustment',target,raw,submission);
      insert into stock_budget_evidence values(jsonb_build_object('scenario','near_budget_physical_padding','project',big_project,'context',c,'receipt',receipt,
        'original',jsonb_build_object('operation','stock_adjustment','projectId',big_project,'target',target,'values',raw),
        'diagnostics',jsonb_build_object('contextJsonbBytes',octet_length(c::text),'receiptJsonbBytes',octet_length(receipt::text),'locationNameCodepoints',(select length(name) from public.inventory_locations where id=big_location),'contextByteLimit',1048576,'retainedByteLimit',2097152)));
    end$budget$;set constraints all immediate;select payload from stock_budget_evidence;rollback;`,
    ),
  );
  await replayFixture(nearBudget);
  assert.deepEqual(snapshot(), scopeBefore);
  pass(
    'a complete near-one-MiB physical location source preserves historical padding and exact public receipt effects without reconstruction or truncation',
  );
  const aggregate = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';' +
        fixtureTargetFunction +
        `create temporary table stock_aggregate_evidence(payload jsonb) on commit drop;
    do $aggregate$ declare c jsonb;raw jsonb;target jsonb;held boolean=false;tx_count bigint;begin
      for i in 1..2 loop perform public.operations_stock(` +
        literal(org) +
        `,'adjustment',jsonb_build_object('project_id',` +
        literal(project) +
        `,'lot_id',` +
        literal(lot) +
        `,'source_location_id',` +
        literal(warehouse) +
        `,'quantity','999999999999999999','reason','Aggregate balance fixture','idempotency_key',gen_random_uuid()));end loop;
      c=public.operation_stock_context(` +
        literal(org) +
        ',' +
        literal(project) +
        `);
      raw=jsonb_build_object('project_id',` +
        literal(project) +
        `,'lot_id',` +
        literal(lot) +
        `,'source_location_id',` +
        literal(warehouse) +
        `,'physical_quantity','0','reason','Unrepresentable count delta','movement_date','','area_id','','task_id','','work_package_id','','estimate_line_id','');
      target=pg_temp.stock_fixture_target(c,'stock_count',raw);select count(*) into tx_count from public.inventory_transactions where organization_id=` +
        literal(org) +
        `;
      begin perform public.operation_stock_commit(` +
        literal(org) +
        ',' +
        literal(project) +
        `,'stock_count',target,raw,gen_random_uuid());exception when invalid_parameter_value then held=true;end;
      if not held or (select count(*) from public.inventory_transactions where organization_id=` +
        literal(org) +
        `)<>tx_count then raise exception 'Unrepresentable count delta must remain atomic';end if;
      insert into stock_aggregate_evidence values(jsonb_build_object('context',c,'raw',raw,'target',target,'diagnostics',jsonb_build_object('countDeltaHeld',held,'aggregateQuantity',(select x->'body'->'quantity' from jsonb_array_elements(c->'choices'->'balances')x where x->'proof'->>'lotId'=` +
        literal(lot) +
        ` and x->'proof'->>'locationId'=` +
        literal(warehouse) +
        `))));
    end$aggregate$;select payload from stock_aggregate_evidence;rollback;`,
    ),
  );
  const aggregateContext = parseOperationStockContext(
    aggregate.context,
    org,
    project,
    owner,
  );
  const aggregateIdentity = {
    operation: 'stock_count',
    projectId: project,
    mode: 'creation',
    recordId: randomUUID(),
  };
  const aggregateReview = model.reviewOperationStock(
    aggregateContext,
    aggregateIdentity,
    aggregate.raw,
  );
  assert.throws(() =>
    model.operationStockSubmission(
      aggregateIdentity,
      aggregate.raw,
      aggregateReview,
    ),
  );
  assert.equal(aggregate.diagnostics.countDeltaHeld, true);
  contexts++;
  evidence.push({
    actor: owner,
    organization: org,
    project,
    context: aggregate.context,
    scenario: 'aggregate_balance_count_delta',
    diagnostics: aggregate.diagnostics,
    rolledBackFixture: true,
  });
  exportEvidence();
  assert.deepEqual(snapshot(), scopeBefore);
  pass(
    'aggregate balances may exceed individual finance quantities while an unrepresentable nonzero count delta remains held without narrowing the physical source',
  );
  const afterRemoval = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ";update public.customers set display_name='TEST ONLY — '||display_name where organization_id=" +
        literal(org) +
        " and display_name not like 'TEST ONLY — %';set local business_os.test_reset_org=" +
        literal(org) +
        ';delete from public.inventory_movements where transaction_id=' +
        literal(gucEnvelope.result.id) +
        ';delete from public.inventory_transactions where id=' +
        literal(gucEnvelope.result.id) +
        ';' +
        sql(gucOriginal, 'receipt_read') +
        ';rollback;',
    ),
  );
  assert.deepEqual(afterRemoval, gucEnvelope);
  const afterEpochReset = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';truncate private.operation_stock_sources;' +
        sql(gucOriginal, 'receipt_read') +
        ';rollback;',
    ),
  );
  assert.deepEqual(afterEpochReset, gucEnvelope);
  assert.deepEqual(snapshot(), scopeBefore);
  assert.throws(
    () => run(auth('select * from private.operation_stock_sources')),
    /permission denied/,
  );
  assert.throws(
    () =>
      run(
        "update private.operation_stock_receipts set receipt='{}' where organization_id=" +
          literal(org),
      ),
    /immutable/i,
  );
  assert.throws(
    () =>
      run(
        'begin;set local role anon;select public.operation_stock_context(' +
          literal(org) +
          ',' +
          literal(project) +
          ');rollback;',
      ),
    /permission denied/,
  );
  pass(
    'independent receipt recovery survives removed physical rows and private source resets while private proof mutation and anonymous access remain denied',
  );
  const markTestCustomers =
    "update public.customers set display_name='TEST ONLY — '||display_name where organization_id=" +
    literal(org) +
    " and display_name not like 'TEST ONLY — %';";
  const exactReset =
    'select public.owner_test_data_reset_execute(' +
    literal(org) +
    ",'RESET '||(select name from public.organizations where id=" +
    literal(org) +
    '),public.owner_test_data_reset_preview(' +
    literal(org) +
    ")->>'signature')";
  assert.throws(() => run(auth(exactReset)), /physical TEST ONLY lineage/);
  assert.throws(() => run(auth(exactReset, member)), /Owner-only/);
  assert.throws(
    () =>
      run(
        'begin;set local request.jwt.claim.sub=' +
          literal(owner) +
          ';' +
          markTestCustomers +
          'set local business_os.test_reset_org=' +
          literal(org) +
          ';delete from public.inventory_transactions where id=' +
          literal(companyZeroCount.result.id) +
          ';commit;',
      ),
    /Historical stock records are immutable/,
  );
  for (const tamper of [
    'set local request.jwt.claim.sub=' + literal(member) + ';',
    'set local business_os.test_reset_org=' + literal(randomUUID()) + ';',
  ])
    assert.throws(
      () =>
        run(
          'begin;set local request.jwt.claim.sub=' +
            literal(owner) +
            ';' +
            markTestCustomers +
            'select private.operation_stock_reset_prepare(' +
            literal(org) +
            ');set local business_os.test_reset_org=' +
            literal(org) +
            ';' +
            tamper +
            'delete from public.inventory_transactions where id=' +
            literal(companyZeroReversal.result.id) +
            ';commit;',
        ),
      /Historical stock records are immutable/,
    );
  assert.throws(
    () =>
      run(
        'begin;set local request.jwt.claim.sub=' +
          literal(owner) +
          ';' +
          markTestCustomers +
          'select private.operation_stock_reset_prepare(' +
          literal(org) +
          ');set local business_os.test_reset_org=' +
          literal(org) +
          ';update public.inventory_lots set label=label where id=' +
          literal(lot) +
          ';commit;',
      ),
    /Historical stock records are immutable/,
  );
  assert.throws(
    () =>
      run(
        auth(
          'select private.operation_stock_reset_prepare(' + literal(org) + ')',
        ),
      ),
    /permission denied/,
  );
  const mixedReset = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';' +
        markTestCustomers +
        `create temporary table stock_mixed_reset(payload jsonb) on commit drop;
    do $mixed$ declare customer uuid;project uuid;held boolean=false;begin
      insert into public.customers(organization_id,display_name) values(` +
        literal(org) +
        `,'Production customer lineage fixture') returning id into customer;
      insert into public.projects(organization_id,customer_id,name,code,assigned_user_id) values(` +
        literal(org) +
        `,customer,'Production lineage fixture','REAL-STOCK-LINEAGE',` +
        literal(owner) +
        `) returning id into project;
      perform public.operations_stock(` +
        literal(org) +
        `,'adjustment',jsonb_build_object('project_id',project,'lot_id',` +
        literal(lot) +
        `,'source_location_id',` +
        literal(store) +
        `,'quantity','0.000001','reason','Mixed lot lineage fixture','idempotency_key',gen_random_uuid()));
      begin perform public.owner_test_data_reset_execute(` +
        literal(org) +
        `,'RESET '||(select name from public.organizations where id=` +
        literal(org) +
        `),public.owner_test_data_reset_preview(` +
        literal(org) +
        `)->>'signature');exception when check_violation then held=true;end;
      if not held or exists(select 1 from private.operation_stock_reset_sessions) or exists(select 1 from private.operation_stock_reset_rows) then raise exception 'Mixed production lineage or failed reset proof escaped';end if;
      insert into stock_mixed_reset values(jsonb_build_object('mixedProductionLineageHeld',held,'privateProofCleanup',true));
    end$mixed$;select payload from stock_mixed_reset;rollback;`,
    ),
  );
  assert.equal(mixedReset.mixedProductionLineageHeld, true);
  assert.deepEqual(snapshot(), scopeBefore);
  evidence.push({
    actor: owner,
    organization: org,
    project,
    scenario: 'reset_protection_boundaries',
    diagnostics: {
      ...mixedReset,
      nonTestLineageHeld: true,
      foreignActorHeld: true,
      wrongOrgHeld: true,
      ordinaryDeleteHeld: true,
      updateHeld: true,
      companyZeroCount: companyZeroCount.result.id,
      companyZeroReversal: companyZeroReversal.result.id,
    },
    rolledBackFixture: true,
  });
  exportEvidence();
  const resetOtherActor = randomUUID();
  const resetExecution = execution
    .replace(/^begin;\s*/, '')
    .replaceAll('Wardrobe recipe', 'After stock reset recipe')
    .replaceAll('TEST-', 'RESET-STOCK-')
    .replaceAll('60000000-0000-4000-8000-000000000001', resetOtherActor)
    .replaceAll(
      'execution.other@example.test',
      'stock-reset-' + resetOtherActor + '@example.test',
    )
    .replaceAll('execution-other-test', 'stock-reset-' + resetOtherActor)
    .replace(
      /select public\.create_organization\(([^;\n]+)\);/g,
      'do $stock_reset_other$ begin perform public.create_organization($1);end $stock_reset_other$;',
    )
    .replace(
      /(insert into public\.organization_entitlements[^;]+);/g,
      '$1 on conflict do nothing;',
    );
  const afterReset = JSON.parse(
    run(
      'begin;set local request.jwt.claim.sub=' +
        literal(owner) +
        ';' +
        fixtureTargetFunction +
        `create temporary table stock_reset_evidence(payload jsonb) on commit drop;
    do $reset$ declare preview jsonb;outcome jsonb;customer uuid;company_count bigint;begin
      update public.customers set display_name='TEST ONLY — '||display_name where organization_id=` +
        literal(org) +
        ` and display_name not like 'TEST ONLY — %';
      select count(*) into company_count from private.operation_stock_company_sources where organization_id=` +
        literal(org) +
        `;
      preview=public.owner_test_data_reset_preview(` +
        literal(org) +
        `);outcome=public.owner_test_data_reset_execute(` +
        literal(org) +
        `,'RESET '||(select name from public.organizations where id=` +
        literal(org) +
        `),preview->>'signature');
      if outcome->'success' is distinct from 'true'::jsonb or exists(select 1 from private.operation_stock_reset_sessions) or exists(select 1 from private.operation_stock_reset_rows) or (select count(*) from private.operation_stock_company_sources where organization_id=` +
        literal(org) +
        `)<company_count then raise exception 'Owner reset must retain company stock authority';end if;
      insert into stock_reset_evidence values(jsonb_build_object('resetSucceeded',outcome->'success','deletedRows',outcome->'deleted_rows','companySourcesBefore',company_count,'companySourcesAfter',(select count(*) from private.operation_stock_company_sources where organization_id=` +
        literal(org) +
        `)));
      insert into public.customers(organization_id,display_name) values(` +
        literal(org) +
        `,'TEST ONLY — Stock after guarded reset') returning id into customer;
      insert into public.projects(organization_id,customer_id,name,code,assigned_user_id) values(` +
        literal(org) +
        `,customer,'After guarded stock reset','AFTER-STOCK-RESET',` +
        literal(owner) +
        `);
    end$reset$;` +
        resetExecution +
        'set local request.jwt.claim.sub=' +
        literal(owner) +
        ';' +
        inventorySetup +
        'end$$;reset role;' +
        `do $purchase$ declare project uuid;receipt_item uuid;location uuid;c jsonb;raw jsonb;target jsonb;receipt jsonb;submission uuid=gen_random_uuid();begin
      select g.project_id,i.id into project,receipt_item from public.goods_receipt_items i join public.goods_receipts g on g.id=i.receipt_id join public.purchase_order_items l on l.id=i.po_item_id where i.organization_id=` +
        literal(org) +
        ` and l.cost_kind='material' and i.accepted_quantity::numeric>0 and not exists(select 1 from public.inventory_lots where receipt_item_id=i.id) order by i.id limit 1;
      select id into location from public.inventory_locations where organization_id=` +
        literal(org) +
        ` and kind='central_store' order by id limit 1;
      c=public.operation_stock_context(` +
        literal(org) +
        `,project);
      if c->'access'->'complete' is distinct from 'true'::jsonb then raise exception 'New project after actual reset needs complete stock authority';end if;
      raw=jsonb_build_object('project_id',project,'receipt_item_id',receipt_item,'destination_location_id',location,'reason','Accepted material after guarded reset','movement_date','','area_id','','task_id','','work_package_id','','estimate_line_id','');
      target=pg_temp.stock_fixture_target(c,'stock_purchase_receipt',raw);receipt=public.operation_stock_commit(` +
        literal(org) +
        `,project,'stock_purchase_receipt',target,raw,submission);
      update stock_reset_evidence set payload=jsonb_build_object('scenario','owner_reset_future_project','project',project,'context',c,'receipt',receipt,'diagnostics',payload||jsonb_build_object('contextJsonbBytes',octet_length(c::text),'receiptJsonbBytes',octet_length(receipt::text)),
        'original',jsonb_build_object('operation','stock_purchase_receipt','projectId',project,'target',target,'values',raw));
    end$purchase$;set constraints all immediate;select payload from stock_reset_evidence;rollback;`,
    ),
  );
  await replayFixture(afterReset);
  assert.deepEqual(snapshot(), scopeBefore);
  pass(
    'a real owner business-data reset retains company authority and a new project immediately accepts a canonical retained purchase after fresh approved procurement',
  );
  passed(
    competingCases +
      ' real competing PostgreSQL session cases including ' +
      lockWaits +
      ' observed lock waits completed without deadlocks',
  );
  console.log(
    JSON.stringify({
      groups,
      contexts,
      canonicalCommands,
      exactReceipts,
      competingCases,
      lockWaits,
      evidenceEntries: evidence.length,
    }),
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  run('drop database if exists "' + database + '" with (force)', base);
  rmSync(schemaDirectory, { recursive: true, force: true });
}
