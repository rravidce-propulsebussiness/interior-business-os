import assert from 'node:assert/strict';
import test from 'node:test';
import {
  constructionSummary,
  interiorSummary,
} from './quotation-summary.ts';

const currency = (amount) => '₹' + amount;

test('construction keeps additional work separate from built-up area', () => {
  const summary = constructionSummary(
    {
      rows: [
        { name: 'Ground', areaSqft: '990.00', amount: '1782000.00' },
        { name: 'First', areaSqft: '990.00', amount: '1782000.00' },
        { name: 'Doors', areaSqft: '2.00', unit: 'piece', amount: '6000.00' },
      ],
      totalAreaSqft: '1980.00',
      total: '3570000.00',
    },
    currency,
  );
  assert.deepEqual(summary.totals, [['Built-up area', '1980.00 sqft']]);
  assert.deepEqual(summary.details[2], ['Doors', '2.00 piece', '₹6000.00']);
  assert.equal(summary.value, '3570000.00');
});

test('interior shows engine discount and preserves unrounded final amount', () => {
  const summary = interiorSummary(
    {
      lines: [
        {
          snapshot: {
            name: 'Panel',
            unit: { label: 'sqft' },
            quantity: '1.25',
            final_amount: '125.625',
          },
        },
      ],
      totals: {
        subtotal: '125.625',
        revision_discount: '12.5625',
        final_amount: '113.0625',
      },
    },
    '10',
    currency,
  );
  assert.deepEqual(summary.details, [['Panel', '1.25 sqft', '₹125.625']]);
  assert.deepEqual(summary.totals, [
    ['Subtotal', '₹125.625'],
    ['Discount (10%)', '₹12.5625'],
  ]);
  assert.equal(summary.value, '113.0625');
});
