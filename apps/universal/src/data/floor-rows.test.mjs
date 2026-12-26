import assert from 'node:assert/strict';
import test from 'node:test';
import { appendFloor, maxFloors, removeFloor } from './floor-rows.ts';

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
