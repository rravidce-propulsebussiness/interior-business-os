import assert from 'node:assert/strict';
import test from 'node:test';
import { stockIssues, stockPatch } from './stock-draft.ts';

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
