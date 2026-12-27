import assert from 'node:assert/strict';
import test from 'node:test';
import { boardOrder } from '../../../../packages/cutlist-engine/src/board-optimizer.ts';

test('order counts actual nested sheets and keeps stock variants apart', () => {
  const stock = {
    material: 'Ply',
    thickness: 18,
    innerLaminate: 'White',
    innerLaminateThickness: 1,
    outerLaminate: 'Oak',
    outerLaminateThickness: 1,
    laminateApplication: 'pre-cut',
    matchLaminateSides: false,
    backingThickness: 6,
    finish: 'Matt',
  };
  const sheet = { ...stock, placements: [{}, {}] };
  const variants = Object.keys(stock).map((key) => ({
    ...sheet,
    [key]: typeof stock[key] === 'number' ? 2 : 'alternate',
  }));
  const groups = boardOrder([
    sheet,
    ...variants,
    { ...sheet, placements: [{}] },
  ]);
  assert.equal(groups.length, 11);
  assert.deepEqual(groups[0], { stock: sheet, sheets: 2, pieces: 3 });
  assert.ok(groups.slice(1).every((group) => group.sheets === 1));
  assert.deepEqual(boardOrder([]), []);
});
