import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewBoqAllowances } from './boq-allowances.ts';

const allowance = { stage: 'Finishes', detail: 'Protection', amount: '12.35' };

test('stage allowances preserve exact paise and print as a separate section', () => {
  const review = reviewBoqAllowances([
    allowance,
    { stage: 'Handover', detail: 'Cleaning', amount: '0.65' },
  ]);
  assert.equal(review.issue, '');
  assert.equal(review.total, 'INR 13.00');
  assert.deepEqual(review.section.rows, [
    ['Finishes', 'Protection', 'INR 12.35'],
    ['Handover', 'Cleaning', 'INR 0.65'],
    ['Total', '', 'INR 13.00'],
  ]);
  assert.equal(reviewBoqAllowances(undefined).section, null);
});

test('invalid or unreadable allowance drafts cannot be printed in part', () => {
  const invalid = [
    { ...allowance, stage: ' ' },
    { ...allowance, detail: null },
    { ...allowance, amount: '1.001' },
    { ...allowance, amount: '-0.01' },
    { ...allowance, amount: 12.35 },
  ];
  for (const item of invalid) {
    const review = reviewBoqAllowances([allowance, item]);
    assert.ok(review.issue);
    assert.equal(review.section, null);
  }
  assert.ok(reviewBoqAllowances({ stage: 'Finishes' }).issue);
  assert.ok(reviewBoqAllowances(Array(51).fill(allowance)).issue);
});
