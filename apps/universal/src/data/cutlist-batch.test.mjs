import assert from 'node:assert/strict';
import test from 'node:test';
import {
  batchPath,
  cutlistId,
  labelBatchCode,
  labelMachining,
  boardPageIndex,
  validPanelNumber,
  withinPieceLimit,
  withoutPanelInputs,
} from './cutlist-batch.ts';
import { cutlistUnitFinish } from './cutlist-unit-finish.ts';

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

test('cutlist and settings preserve batch identity and original drafts', () => {
  const id = 'batch-00000000-0000-4000-8000-000000000001';
  assert.equal(cutlistId(undefined), 'working-cutlist');
  assert.equal(batchPath('cutlist', 'working-cutlist'), '/cutlist');
  assert.equal(cutlistId(id), id);
  for (const page of ['manufacturing', 'cutlist'])
    assert.equal(batchPath(page, id), '/' + page + '?batch=' + id);
  for (const value of ['', id + '/other', [id], null, 'working-quotation'])
    assert.equal(cutlistId(value), null);
  assert.throws(() => batchPath('cutlist', 'invalid'));
});

test('factory labels identify separate batches and unreviewed work', () => {
  const id = 'batch-00000000-0000-4000-8000-0000abcdef01';
  assert.equal(labelBatchCode(id), 'ABCDEF01');
  assert.equal(labelBatchCode('working-cutlist'), '');
  assert.throws(() => labelBatchCode('not-a-batch'));
  assert.equal(labelMachining([], false), 'No machining specified');
  assert.equal(labelMachining(['Hole'], false), 'Review required · Hole');
  assert.equal(labelMachining(['Hole', 'Slot'], true), 'Hole; Slot');
});

test('unit and shutter finishes preserve blank inheritance and explicit zero', () => {
  assert.deepEqual(cutlistUnitFinish({ shutterEdgeBand: '' }, true), {});
  const values = {
    unitEdgeBand: '1.25',
    shutterEdgeBand: '0',
    shutterLaminateOut: '  Indigo  ',
  };
  assert.deepEqual(cutlistUnitFinish(values, true), {
    edgeBandThickness: 1.25,
    shutterEdgeBandThickness: 0,
    shutterLaminateOut: 'Indigo',
  });
  assert.deepEqual(cutlistUnitFinish(values, false), {
    edgeBandThickness: 1.25,
  });
  for (const unitEdgeBand of ['10.01', '-1', '1e0'])
    assert.throws(() => cutlistUnitFinish({ unitEdgeBand }, true), /0 and 10/);
});
