import { describe, expect, it } from 'vitest';
import {
  balancedSpliceGroups,
  solveSpliceLevels,
} from './column-splice-solver';

describe('automatic splice grouping and level search', () => {
  it('finds two equal-area groups when first-fit packing incorrectly needs three', () => {
    const result = balancedSpliceGroups([
      { dia: 16, count: 4 },
      { dia: 20, count: 2 },
    ]);
    expect(result.groups).toHaveLength(2);
    expect(result.groups.map((g) => g.area)).toEqual([912, 912]);
    for (const group of result.groups)
      expect(group.bars).toEqual([
        { dia: 20, count: 1 },
        { dia: 16, count: 2 },
      ]);
  });
  it('does not invent a half-bar partition or put more than half the area into a splice group', () => {
    const result = balancedSpliceGroups([{ dia: 16, count: 5 }]);
    expect(result.groups).toHaveLength(3);
    expect(result.groups.every((g) => g.area <= result.total / 2)).toBe(true);
    expect(
      result.groups.reduce(
        (n, g) => n + g.bars.reduce((m, b) => m + b.count, 0),
        0,
      ),
    ).toBe(5);
  });
  it('moves earlier splice levels when a later lift needs the slack for stock length', () => {
    expect(
      solveSpliceLevels(
        [
          { low: 0, high: 10 },
          { low: 10, high: 10 },
        ],
        [{ minDelta: 0, maxDelta: 2 }],
        false,
      ),
    ).toEqual([8, 10]);
    expect(
      solveSpliceLevels(
        [
          { low: 0, high: 7 },
          { low: 10, high: 10 },
        ],
        [{ minDelta: 0, maxDelta: 2 }],
        false,
      ),
    ).toBeUndefined();
    expect(
      solveSpliceLevels([{ low: 0.2, high: 0.8 }], [], false),
    ).toBeUndefined();
  });
  it('matches an exhaustive millimetre-level oracle for both batch preferences', () => {
    for (let a = 0; a <= 3; a++)
      for (let b = 0; b <= 3; b++)
        for (let delta = -2; delta <= 2; delta++) {
          const ranges = [
            { low: a, high: 4 },
            { low: b, high: 5 },
            { low: 2, high: 6 },
          ];
          const links = [
            { minDelta: delta, maxDelta: delta + 1 },
            { minDelta: -1, maxDelta: 2 },
          ];
          const feasible = [];
          for (let x = a; x <= 4; x++)
            for (let y = b; y <= 5; y++)
              for (let z = 2; z <= 6; z++)
                if (
                  y - x >= delta &&
                  y - x <= delta + 1 &&
                  z - y >= -1 &&
                  z - y <= 2
                )
                  feasible.push([x, y, z]);
          for (const preferHigh of [false, true]) {
            const result = solveSpliceLevels(ranges, links, preferHigh);
            expect(Boolean(result)).toBe(feasible.length > 0);
            if (result) expect(feasible).toContainEqual(result);
          }
        }
  });
});
