import assert from 'node:assert/strict';
import test from 'node:test';
import { boqKitchenMeasures } from './boq-kitchens.ts';
import { boqFloorCounts } from './boq-floor-counts.ts';

const kitchen = {
  id: 'kitchen-1',
  name: 'East kitchen',
  platformFeet: '12',
  platformDepthFeet: '2.5',
  wallTileFeet: '10',
  wallTileHeightFeet: '2',
};
const floor = (inputs, name = 'Ground') => ({ floor: name, inputs });

test('measured kitchens drive counts without changing the saved typical count', () => {
  const inputs = [
    floor({ count_kitchens: '4', kitchenSchedule: [kitchen] }),
    floor({ kitchenSchedule: [{ ...kitchen, id: 'kitchen-2' }] }),
    floor({ kitchenSchedule: [] }, 'First'),
    floor({}, 'Second'),
  ];
  const { measuredRows, schedules } = boqKitchenMeasures(inputs);
  assert.equal(schedules.get('Ground').length, 2);
  assert.equal(schedules.get('Ground')[0].platformDepthFeet, 2.5);
  assert.deepEqual(schedules.get('First'), []);
  assert.equal(schedules.has('Second'), false);
  assert.deepEqual(boqFloorCounts(measuredRows, [['kitchens', 'Kitchens']]), {
    Ground: { kitchens: 2 },
    First: { kitchens: 0 },
    Second: {},
  });
  assert.equal(inputs[0].inputs.count_kitchens, '4');
});

test('measured kitchens reject partial floors and incomplete dimensions', () => {
  assert.throws(
    () =>
      boqKitchenMeasures([floor({ kitchenSchedule: [kitchen] }), floor({})]),
    /every section/,
  );
  for (const [changes, error] of [
    [{ platformFeet: '' }, /each dimension/],
    [{ platformDepthFeet: '501' }, /each dimension/],
    [{ platformDepthFeet: '0' }, /both dimensions/],
    [{ wallTileHeightFeet: '-1' }, /each dimension/],
  ]) {
    assert.throws(
      () =>
        boqKitchenMeasures([
          floor({ kitchenSchedule: [{ ...kitchen, ...changes }] }),
        ]),
      error,
    );
  }
});
