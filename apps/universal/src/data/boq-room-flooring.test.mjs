import assert from 'node:assert/strict';
import test from 'node:test';
import { boqRoomFlooring } from './boq-room-flooring.ts';

const parseFeet = (value) => (value.trim() ? Number(value) : null);
const floor = (name, inputs = {}) => ({ floor: name, inputs });

test('room flooring combines measured sections and keeps excluded floors separate', () => {
  const excluded = { roomFlooringExcluded: true, roomFlooringSchedule: 'old' };
  const rooms = boqRoomFlooring(
    [
      floor('Ground', { roomFlooringSchedule: 'Living = 12 × 10' }),
      floor('Ground', { roomFlooringSchedule: 'Study = 8.5 × 6' }),
      floor('Ground', { roomFlooringExcluded: true }),
      floor('First', excluded),
      floor('Second', { roomFlooringSchedule: '' }),
    ],
    parseFeet,
  );
  assert.deepEqual(rooms.get('Ground'), [
    { name: 'Living', lengthFeet: 12, widthFeet: 10 },
    { name: 'Study', lengthFeet: 8.5, widthFeet: 6 },
  ]);
  assert.deepEqual(rooms.get('First'), []);
  assert.equal(rooms.has('Second'), false);
});

test('partial floors and malformed rooms do not silently fall back to estimates', () => {
  for (const input of [
    'Living = 12 × 0',
    'Living = 12 × 501',
    'Living = 12 × 8 × 2',
    '= 12 × 10',
    'Living = 12 × 10\nStudy',
  ]) {
    const section = floor('Ground', { roomFlooringSchedule: input });
    assert.throws(
      () => boqRoomFlooring([section], parseFeet),
      /room name = length × width/,
    );
  }
  const schedule = { roomFlooringSchedule: 'Living = 12 × 10' };
  const measured = floor('Ground', schedule);
  assert.throws(
    () => boqRoomFlooring([measured, floor('Ground')], parseFeet),
    /every section/,
  );
  const rooms = Array(41).fill(measured);
  assert.throws(() => boqRoomFlooring(rooms, parseFeet), /up to 40/);
});
