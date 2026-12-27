import assert from 'node:assert/strict';
import test from 'node:test';
import { boqWalls } from './boq-walls.ts';

const wall = {
  id: 'wall-1',
  name: ' Front wall ',
  location: 'external',
  count: '2',
  thicknessIn: 9,
  lengthFeet: '30',
  heightFeet: '10',
};
const floor = (wallSchedule, name = 'Ground') => ({
  floor: name,
  inputs: { wallSchedule },
});
const parse = (value) => (value ? Number(value) : null);

test('wall counts carry measured dimensions and thicknesses into the BOQ', () => {
  assert.deepEqual(boqWalls([floor([wall]), floor([], 'First')], parse), {
    Ground: [
      {
        ...wall,
        name: 'Front wall',
        count: 2,
        lengthFeet: 30,
        heightFeet: 10,
      },
    ],
  });
});

test('incomplete or invalid walls cannot silently fall back to estimates', () => {
  for (const value of [
    { name: ' ' },
    { location: 'other' },
    { thicknessIn: 8 },
    { count: '201' },
    { count: '0' },
    { count: '3.5' },
    { lengthFeet: '0.001' },
    { heightFeet: '501' },
    { heightFeet: '' },
    { heightFeet: 'bad' },
  ]) {
    assert.throws(
      () => boqWalls([floor([{ ...wall, ...value }])], parse),
      /Complete the name/,
    );
  }
  assert.throws(
    () => boqWalls([floor([null])], parse),
    /Review the saved wall measurements/,
  );
  assert.throws(
    () => boqWalls([floor([wall]), floor([wall])], parse),
    /Complete the name/,
  );
});
