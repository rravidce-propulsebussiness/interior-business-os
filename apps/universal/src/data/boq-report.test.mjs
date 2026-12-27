import assert from 'node:assert/strict';
import test from 'node:test';
import { boqSections, readableBoq } from './boq-report.ts';

const result = {
  floors: [{ name: 'Ground', areaSqft: 990, heightFeet: 11 }],
  steel: [{ diameter: 12, kg: 51.4, bars: 5 }],
  warnings: Array.from({ length: 12 }, (_, i) => 'Check ' + i),
  lines: Array.from({ length: 80 }, (_, i) => ({
    id: String(i),
    name: 'Area ' + i,
    section: 'Finishes',
    outputs: [
      { name: 'Tiles', quantity: 120.5678, unit: 'sqft', order: '9 boxes' },
    ],
    notes: 'Include wastage',
  })),
};

test('large BOQs keep quantities, orders, allowances and warnings', () => {
  const sections = boqSections(result);
  assert.equal(sections.length, 4);
  assert.deepEqual(sections[0].rows[0], ['Ground', 990, '11']);
  assert.deepEqual(sections[1].rows[0], [12, 51.4, 5]);
  assert.deepEqual(sections[2].rows.at(-1), ['Check 11']);
  assert.equal(sections[3].rows.length, 160);
  assert.deepEqual(sections[3].rows.at(-2), [
    'Finishes · Area 79',
    'Tiles',
    '120.568 sqft',
    '9 boxes',
  ]);
  assert.equal(sections[3].rows.at(-1).at(-1), 'Include wastage');
});

test('tables split at the renderer row limit without losing a row', () => {
  const lines = Array(1001).fill(result.lines[0]);
  const sections = boqSections({ ...result, lines });
  assert.equal(sections[3].rows.length, 2000);
  assert.equal(sections[4].rows.length, 2);
});

test('damaged stored results cannot reach quantity formatting', () => {
  assert.ok(readableBoq(result));
  for (const patch of [
    { floors: [null] },
    { warnings: [{}] },
    { steel: [null] },
    { lines: [{ ...result.lines[0], outputs: [{ quantity: 'bad' }] }] },
  ])
    assert.equal(readableBoq({ ...result, ...patch }), null);
});
