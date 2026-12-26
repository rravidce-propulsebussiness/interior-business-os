import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOARD_SIZES,
  checkBoardFit,
  optimizeBoardLayout,
} from '../../../../packages/cutlist-engine/src/board-optimizer.ts';
import { assertBoardCoverage } from './board-coverage.ts';

const board = { length: 2440, width: 1220 };
const panel = {
  id: 'one',
  code: 'C1',
  length: 600,
  width: 600,
  grain: 'width',
  quantity: 2,
  material: 'Ply',
  thickness: 18,
  innerLaminate: 'White',
};
const plan = (panels) => optimizeBoardLayout(panels, board);

test('width grain on square panels still rotates the grain axis', () => {
  const boards = plan([panel]);
  assertBoardCoverage([panel], boards);
  assert.equal(boards[0].placements.length, 2);
  assert.ok(boards[0].placements.every((piece) => piece.rotated));
});

test('oversized panels cannot disappear from a partial board plan', () => {
  const panels = [panel, { ...panel, id: 'two', code: 'C2', length: 5000 }];
  const boards = plan(panels);
  assert.throws(
    () => assertBoardCoverage(panels, boards),
    /Unplaced panels: C2/,
  );
  assert.throws(() => assertBoardCoverage([panel], [...boards, ...boards]));
});

test('material separators cannot combine incompatible sheet finishes', () => {
  const a = { ...panel, material: 'Ply|18', quantity: 1 };
  const b = { ...panel, id: 'b', innerLaminate: '18|White', quantity: 1 };
  const boards = plan([a, b]);
  assert.equal(boards.length, 2);
  assertBoardCoverage([a, b], boards);
});

test('board advice respects both trimmed edges, grain and all panels', () => {
  const back = { ...panel, length: 2100, width: 1764, grain: 'length' };
  const check = (items, t = 10) => checkBoardFit(items, BOARD_SIZES[0], t);
  assert.throws(() => check([back]), /Select the 8 × 6 ft board/);
  assert.doesNotThrow(() => checkBoardFit([back], BOARD_SIZES[1], 33));
  assert.throws(() => check([back], 34), /No listed board/);
  const side = { ...panel, length: 700, width: 2600 };
  assert.throws(() => check([back, side]), /Select the 9 × 6 ft board/);
  assert.throws(() => check([{ ...back, grain: 'width' }]), /No listed board/);
});
