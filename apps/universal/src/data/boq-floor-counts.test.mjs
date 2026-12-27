import assert from 'node:assert/strict';
import test from 'node:test';
import { boqEstimateRows, boqFloorCounts } from './boq-floor-counts.ts';

const fields = [
  ['windows', 'Windows', 'Doors & windows'],
  ['bathrooms', 'Bathrooms', 'Bathrooms & kitchens'],
];
const floor = (floor, inputs = {}) => ({ floor, inputs });

test('the strict quotation parser receives only its own floor fields', () => {
  const geometry = { name: 'Ground', lengthFeet: '18', widthFeet: '55' };
  const measurements = {
    ...geometry,
    count_windows: '0',
    count_bathrooms: '1',
  };
  assert.deepEqual(boqEstimateRows([measurements], fields), [geometry]);
  assert.equal(measurements.count_windows, '0');
  assert.deepEqual(boqEstimateRows([{ ...geometry, unknown: '' }], fields), [
    { ...geometry, unknown: '' },
  ]);
});

test('entered counts replace only their own floor estimate and preserve zero', () => {
  assert.deepEqual(
    boqFloorCounts(
      [
        floor('Ground', { count_windows: '0', count_bathrooms: '' }),
        floor('First', { count_bathrooms: '2' }),
        floor('Second'),
      ],
      fields,
    ),
    { Ground: { windows: 0 }, First: { bathrooms: 2 }, Second: {} },
  );
});

test('counts from measured sections of a shared floor are summed', () => {
  assert.deepEqual(
    boqFloorCounts(
      [
        floor('Ground', { count_windows: '0' }),
        floor('Ground', { count_windows: '4' }),
      ],
      fields,
    ),
    { Ground: { windows: 4 } },
  );
});

test('partial or invalid measurements cannot silently replace an estimate', () => {
  for (const value of [undefined, '', '1.5', '-1', '1e1', 4, '1000'])
    assert.throws(
      () =>
        boqFloorCounts(
          [
            floor('Ground', { count_windows: '2' }),
            floor('Ground', { count_windows: value }),
          ],
          fields,
        ),
      /whole numbers/,
    );
  assert.throws(
    () =>
      boqFloorCounts(
        [
          floor('Ground', { count_windows: '500' }),
          floor('Ground', { count_windows: '500' }),
        ],
        fields,
      ),
    /cannot exceed 999/,
  );
});
