import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendFloor,
  boqSlab,
  matchesFloorPreview,
  maxFloors,
  quotationFloors,
  removeFloor,
} from './floor-rows.ts';

test('G+1 copies the selected dimensions and rate without reusing IDs', () => {
  const ground = {
    id: 'old',
    name: 'Ground floor',
    lengthFeet: '18',
    widthFeet: '55',
    heightFeet: '11',
    ratePerSqft: '1950.50',
  };
  const rows = appendFloor([ground], 0);
  assert.deepEqual(rows[1], {
    name: 'Floor 2',
    lengthFeet: '18',
    widthFeet: '55',
    heightFeet: '11',
    ratePerSqft: '1950.50',
  });
  rows[1].widthFeet = '30';
  assert.equal(ground.widthFeet, '55');
});

test('removing a middle floor avoids duplicate names on the next add', () => {
  const rows = removeFloor([{}, {}, { name: ' FLOOR 3 ' }], 1);
  assert.equal(appendFloor(rows)[2].name, 'Floor 4');
  assert.equal(appendFloor(rows, 0)[2].lengthFeet, '');
});

test('floor actions enforce the last row and upper bounds', () => {
  const one = [{}];
  assert.equal(removeFloor(one, 0), one);
  assert.equal(appendFloor(one, 1), one);
  const full = Array.from({ length: maxFloors }, () => ({}));
  assert.equal(appendFloor(full), full);
  assert.equal(appendFloor(full, 0), full);
});

test('quotation import isolates BOQ inputs and preserves exact decimals', () => {
  const rows = appendFloor(appendFloor([]), 0);
  rows[1].ratePerSqft = '1800.50';
  const source = {
    mode: 'construction',
    customer: 'Private',
    rows: rows.map((row) => ({ ...row, id: 'private', notes: 'private' })),
  };
  const copy = quotationFloors(source);
  assert.deepEqual(copy, rows);
  copy[0].name = 'Renamed';
  assert.equal(source.rows[0].name, 'Floor 1');
});

test('quotation import rejects interior and incomplete or oversized drafts', () => {
  const rows = appendFloor([]);
  assert.throws(() => quotationFloors({ mode: 'interior', rows }));
  for (const invalid of [
    null,
    [],
    [null],
    [{ ...rows[0], kind: 'additional' }],
    [{ ...rows[0], unit: 'wall_sqft' }],
    [{ ...rows[0], widthFeet: ' ' }],
    [{ ...rows[0], name: {} }],
    Array(maxFloors + 1).fill(rows[0]),
  ])
    assert.throws(() =>
      quotationFloors({ mode: 'construction', rows: invalid }),
    );
});

test('new floors default to 11 feet and copied heights stay unchanged', () => {
  assert.equal(appendFloor([])[0].heightFeet, '11');
  assert.equal(appendFloor([{ heightFeet: '10' }], 0)[1].heightFeet, '10');
});

test('BOQ thickness keeps fractional inches and rejects silent clamping', () => {
  assert.equal(boqSlab(undefined), '5');
  for (const value of ['3', '5.25', '10.00'])
    assert.equal(boqSlab(value), value);
  for (const value of ['', null, '10.01', '12', '3.123', '5x5'])
    assert.throws(() => boqSlab(value));
});

test('BOQ replacement requires the same saved quotation preview', () => {
  const data = { rows: appendFloor([]), mode: 'construction', title: 'Site' };
  const quote = { id: 'working-quotation', revision: 1, data };
  const preview = {
    quotationId: quote.id,
    revision: 1,
    title: data.title,
    rows: quotationFloors(data),
    slab: '5',
  };
  assert.ok(matchesFloorPreview(quote, preview));
  for (const latest of [
    null,
    { ...quote, id: 'another' },
    { ...quote, revision: 2 },
    { ...quote, data: { ...data, rows: [] } },
    { ...quote, data: { ...data, mode: 'interior' } },
    { ...quote, data: { ...data, slabThicknessIn: '5.5' } },
  ])
    assert.equal(matchesFloorPreview(latest, preview), false);
});
