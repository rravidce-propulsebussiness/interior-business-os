import assert from 'node:assert/strict';
import test from 'node:test';
import { siteQuantityIssues } from './site-quantities.ts';

test('material checks retain precision and address each invalid row', () => {
  const draft = {
    source_location_id: 'abc',
    destination_location_id: 'ABC',
    items: ['1234567890123456789.123456', '0', '-0.000001', '0.000001'].map(
      (quantity) => ({ quantity }),
    ),
  };
  const issues = siteQuantityIssues('request_create', draft);
  assert.deepEqual(
    issues.map((issue) => issue.path),
    ['destination_location_id', 'items.1.quantity', 'items.2.quantity'],
  );
  assert.equal(draft.items[0].quantity, '1234567890123456789.123456');
});

test('work progress checks boundaries and accepted versus completed', () => {
  const progress = (completed_percentage, accepted_percentage) =>
    siteQuantityIssues('work_order_progress', {
      completed_percentage,
      accepted_percentage,
    });
  assert.deepEqual(progress('100', '100.000000'), []);
  assert.deepEqual(progress('0.000001', '0'), []);
  assert.equal(progress('50', '50.000001')[0].path, 'accepted_percentage');
  assert.equal(progress('100.000001', '-0.1').length, 2);
  for (const action of ['work_order_create', 'work_order_measure']) {
    assert.equal(siteQuantityIssues(action, { quantity: '0' }).length, 1);
    assert.deepEqual(siteQuantityIssues(action, { quantity: '0.001' }), []);
  }
});

test('agreed amounts reject negative fractions without rounding', () => {
  const check = (agreed_amount) =>
    siteQuantityIssues('work_order_create', { quantity: '1', agreed_amount });
  assert.equal(check('-0.000001')[0].path, 'agreed_amount');
  assert.deepEqual(check('0'), []);
  assert.deepEqual(check('9999999999999999999.999999'), []);
});

test('approvals allow zero and reject duplicate or negative rows', () => {
  const items = [
    { id: 'item-a', approved_quantity: '0' },
    { id: 'ITEM-A', approved_quantity: '-0.000001' },
    { id: 'item-b', approved_quantity: '9999999999999999999.999999' },
  ];
  const review = (rows) =>
    siteQuantityIssues('request_approve', { items: rows });
  assert.deepEqual(review([items[0], items[2]]), []);
  assert.deepEqual(
    review(items).map((issue) => issue.path),
    ['items.1.id', 'items.1.approved_quantity'],
  );
});

test('milestone completion rejects percentages outside the exact range', () => {
  const check = (value) =>
    siteQuantityIssues('milestone_progress', { completion_percentage: value });
  for (const value of ['-0.000001', '100.000001']) {
    assert.equal(check(value)[0].path, 'completion_percentage');
  }
  for (const value of ['0', '25.500001', '100', '100.000000']) {
    assert.deepEqual(check(value), []);
  }
});
