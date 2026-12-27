import assert from 'node:assert/strict';
import test from 'node:test';
import { stockIssueIssues, stockIssues, stockPatch } from './stock-draft.ts';

test('stock edits retain identity and separate drafts get separate IDs', () => {
  let counter = 0;
  const create = () => 'local-' + ++counter;
  const first = stockPatch({}, { quantity: '1' }, create);
  const next = stockPatch(first, { idempotency_key: 'other' }, create);
  assert.equal(next.idempotency_key, first.idempotency_key);
  assert.notEqual(
    stockPatch({}, {}, create).idempotency_key,
    first.idempotency_key,
  );
  assert.equal(counter, 2);
});

test('movements, inventory counts and signed adjustments differ', () => {
  const valid = (action, quantity) =>
    !stockIssues(action, { quantity, physical_quantity: quantity }).length;
  assert.ok(valid('stock_count', '0'));
  assert.ok(!valid('stock_count', '-1'));
  assert.ok(valid('stock_adjustment', '-0.000001'));
  assert.ok(!valid('stock_adjustment', '-0.000000'));
  assert.ok(!valid('stock_transfer', '0.000000'));
  assert.ok(!valid('stock_scrap', '-2'));
  assert.ok(valid('stock_issue_to_site', '0.000001'));
});

test('a transfer cannot target its own source', () => {
  const result = stockIssues('stock_transfer', {
    source_location_id: 'AA',
    destination_location_id: 'aa',
  });
  assert.equal(result[0].path, 'destination_location_id');
});

function approvedIssue() {
  const item = {
    request_id: 'request',
    project_id: 'project',
    variant_id: 'cement',
    unit: 'bag',
    quantity: '5.000001',
    approved_quantity: '3.000001',
    issued_quantity: '1',
  };
  const request = {
    project_id: 'project',
    source_location_id: 'store',
    destination_location_id: 'site',
  };
  const lot = { variant_id: 'cement', unit: 'bag' };
  const record = (module, id, data, status) => ({
    module,
    id,
    confirmation: 'server',
    data,
    status,
  });
  const rows = new Map([
    [
      'item',
      record('material_issue_request_items', 'item', item, 'partially_issued'),
    ],
    [
      'request',
      record('material_issue_requests', 'request', request, 'partially_issued'),
    ],
    ['lot', record('inventory_lots', 'lot', lot, 'active')],
  ]);
  const draft = {
    request_item_id: 'item',
    project_id: 'project',
    lot_id: 'lot',
    source_location_id: 'store',
    destination_location_id: 'site',
    quantity: '2.000001',
  };
  const store = {
    async get(module, id) {
      const row = rows.get(id);
      return row?.module === module ? row : null;
    },
  };
  const review = (patch = {}) =>
    stockIssueIssues(store, { ...draft, ...patch }, () => true);
  return { item, lot, rows, store, draft, review };
}

test('site issue uses the exact unissued portion of the approval', async () => {
  const { item, review } = approvedIssue();
  assert.deepEqual(await review(), {});
  assert.match((await review({ quantity: '2.000002' })).quantity, /balance/);
  assert.match((await review({ quantity: '0' })).quantity, /positive/);
  item.issued_quantity = '3.000002';
  assert.match((await review()).request_item_id, /approved and issued/);
});

test('site issues match project, route, material and unit', async () => {
  const { lot, review } = approvedIssue();
  const otherProject = await review({ project_id: 'elsewhere' });
  assert.match(otherProject.request_item_id, /selected project/);
  const otherRoute = await review({
    source_location_id: 'other-store',
    destination_location_id: 'other-site',
  });
  assert.match(otherRoute.source_location_id, /source/);
  assert.match(otherRoute.destination_location_id, /destination/);
  lot.variant_id = 'paint';
  assert.match((await review()).lot_id, /requested material and unit/);
  lot.variant_id = 'cement';
  lot.unit = 'tonne';
  assert.match((await review()).lot_id, /requested material and unit/);
});

test('site issue requires approved parent and current scope', async () => {
  const { rows, review, store, draft } = approvedIssue();
  rows.get('request').status = 'submitted';
  assert.match((await review()).request_item_id, /available approved/);
  rows.delete('request');
  assert.match((await review()).request_item_id, /available approved/);
  const noScope = await stockIssueIssues(store, draft, () => false);
  assert.match(noScope.request_item_id, /available approved/);
});
