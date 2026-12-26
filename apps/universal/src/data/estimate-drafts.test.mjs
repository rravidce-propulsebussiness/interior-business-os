import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  isEstimateDraft,
  linkedBoqPath,
  sourceQuotationId,
} from './estimate-drafts.ts';

test('each local estimate opens a distinct BOQ and reads its own source', () => {
  const first = 'estimate-' + randomUUID();
  const second = 'estimate-' + randomUUID();
  assert.notEqual(linkedBoqPath(first), linkedBoqPath(second));
  for (const id of [first, second]) {
    assert.equal(isEstimateDraft(id), true);
    assert.equal(sourceQuotationId(linkedBoqPath(id).split('/').at(-1)), id);
  }
});

test('existing working drafts are preserved without aliasing other rows', () => {
  assert.equal(linkedBoqPath('working-quotation'), '/boq');
  assert.equal(sourceQuotationId('working-boq'), 'working-quotation');
  for (const id of ['', 'estimate-1', randomUUID(), '../working-quotation']) {
    assert.equal(isEstimateDraft(id), false);
    assert.throws(() => linkedBoqPath(id));
    assert.throws(() => sourceQuotationId(id));
  }
});
