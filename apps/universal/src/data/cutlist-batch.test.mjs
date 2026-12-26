import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boardPageIndex,
  validPanelNumber,
  withinPieceLimit,
  withoutPanelInputs,
} from './cutlist-batch.ts';

test('shrinking layouts keep the last available board page visible', () => {
  assert.equal(boardPageIndex(3, 13), 3);
  assert.equal(boardPageIndex(3, 12), 2);
  assert.equal(boardPageIndex(3, 4), 0);
  assert.equal(boardPageIndex(3, 0), 0);
});

test('batch limit covers edits across multiple rows', () => {
  const batch = (quantity) => [{ quantity: 4999 }, { quantity }];
  assert.equal(withinPieceLimit(batch(1)), true);
  for (const quantity of [2, 0, -1, 0.5, NaN, Infinity])
    assert.equal(withinPieceLimit(batch(quantity)), false);
});

test('panel values use manufacturing bounds and allow decimal entry', () => {
  assert.equal(validPanelNumber('1400.', 'length'), true);
  assert.equal(validPanelNumber('6000', 'width'), true);
  assert.equal(validPanelNumber('6000.01', 'length'), false);
  assert.equal(validPanelNumber('0', 'L2'), true);
  assert.equal(validPanelNumber('10.1', 'W1'), false);
  for (const input of ['', '0', '1.5', '5001', '1e2', '-2'])
    assert.equal(validPanelNumber(input, 'quantity'), false);
});

test('removing a panel clears only its own retained edits', () => {
  const inputs = { 'a:length': '', 'a:W1': '2', 'aa:width': '100' };
  assert.deepEqual(withoutPanelInputs(inputs, 'a'), { 'aa:width': '100' });
  assert.equal(inputs['a:length'], '');
});
