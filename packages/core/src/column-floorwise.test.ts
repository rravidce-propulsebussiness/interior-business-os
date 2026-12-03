import { describe, expect, it } from 'vitest';
import { allocateColumnStock, planColumnCuts } from './column-bbs';

const input = {
  mark: 'C1',
  count: 12,
  bars: [{ dia: 12, count: 4 }],
  floors: Array.from({ length: 5 }, () => ({
    heightMm: 3353,
    jointDepthMm: 305,
  })),
  meshToPlinthMm: 1778,
  concreteToPlinthMm: 1524,
  widthMm: 300,
  depthMm: 305,
  coverMm: 40,
  ringDia: 8,
  ringSpacingMm: 152,
  lapMm: 600,
  stockMm: 12000,
  cutLossMm: 0,
  bbs: { baseExtraMm: 150, roofExtraMm: 300, crossTieCount: 0 },
};
const main = (p: ReturnType<typeof planColumnCuts>) =>
  p.cuts.filter((c) => c.diameter === 12);

describe('one-storey column lifts', () => {
  it('keeps five-floor main bars in short lifts even with longer supplier stock', () => {
    const plan = planColumnCuts(input);
    expect(plan.mainPending).toBe(false);
    const pieces = main(plan);
    expect(pieces).toHaveLength(12); // two stagger groups × starter + four continuations + roof
    expect(Math.max(...pieces.map((c) => c.lengthMm))).toBeLessThan(4500);
    expect([...new Set(pieces.map((c) => c.stage))]).toEqual([0, 1, 2, 3, 4]);
    expect(main(planColumnCuts({ ...input, stockMm: 24000 }))).toEqual(pieces);
  });
  it('buys each continuation before casting the lower storey it crosses', () => {
    const pieces = main(planColumnCuts(input));
    for (const group of [1, 2]) {
      const byMark = (suffix: string) =>
        pieces.find((c) => c.mark === `C1-G${group}-${suffix}`)!;
      expect(byMark('L1').stage).toBe(0);
      expect(byMark('L2').stage).toBe(0);
      expect(byMark('L3').stage).toBe(1);
      expect(byMark('L4').stage).toBe(2);
      expect(byMark('L5').stage).toBe(3);
      expect(byMark('roof').stage).toBe(4);
    }
  });
  it('includes underground/plinth length, every actual lap, and both anchorage extras exactly once', () => {
    const pieces = main(planColumnCuts(input));
    const vertical =
      input.meshToPlinthMm + input.floors.reduce((n, f) => n + f.heightMm, 0);
    const expectedPerBar =
      vertical +
      input.floors.length * input.lapMm +
      input.bbs.baseExtraMm +
      input.bbs.roofExtraMm;
    expect(pieces.reduce((n, c) => n + c.lengthMm * c.count, 0)).toBe(
      expectedPerBar * 4 * input.count,
    );
    const stock = allocateColumnStock(pieces, input.stockMm, input.cutLossMm);
    for (const row of stock)
      expect(row.openingMm + row.rods * row.stockMm).toBe(
        row.installedMm + row.closingMm + row.lossMm,
      );
    expect(stock.some((r) => r.stage > 0 && r.openingMm > 0)).toBe(true);
  });
  it('screens all stagger groups inside each clear central-half zone with adequate centre separation', () => {
    const plan = planColumnCuts(input);
    for (const [i, floor] of input.floors.entries()) {
      const base =
        input.meshToPlinthMm +
        input.floors.slice(0, i).reduce((n, f) => n + f.heightMm, 0);
      const clear = floor.heightMm - floor.jointDepthMm;
      const margin = Math.max(
        clear / 4,
        2 * Math.max(input.widthMm, input.depthMm),
      );
      const laps = plan.laps
        .filter((l) => l.floor === i)
        .sort((a, b) => a.start - b.start);
      expect(laps).toHaveLength(2);
      for (const lap of laps) {
        expect(lap.start).toBeGreaterThanOrEqual(base + margin);
        expect(lap.end).toBeLessThanOrEqual(base + clear - margin);
        expect(lap.end - lap.start).toBe(input.lapMm);
      }
      expect(laps[1]!.start - laps[0]!.start).toBeGreaterThanOrEqual(
        1.3 * input.lapMm,
      );
    }
  });
  it('does not substitute continuous bars or issue a partial main schedule when laps cannot fit', () => {
    const plan = planColumnCuts({ ...input, lapMm: 914 });
    expect(plan.mainPending).toBe(true);
    expect(main(plan)).toEqual([]);
    expect(plan.laps).toEqual([]);
    expect(plan.warnings.join(' ')).toContain(
      'no multi-floor bars substituted',
    );
    expect(main(planColumnCuts({ ...input, stockMm: 3500 }))).toEqual([]);
  });
  it('requires a reviewed mechanical splice for large bars rather than inventing laps', () => {
    const plan = planColumnCuts({ ...input, bars: [{ dia: 40, count: 4 }] });
    expect(plan.mainPending).toBe(true);
    expect(plan.cuts.some((c) => c.diameter === 40)).toBe(false);
    expect(plan.warnings.join(' ')).toContain('coupler');
  });
  it('uses a single lift without unnecessary laps for a one-floor column', () => {
    const plan = planColumnCuts({ ...input, floors: [input.floors[0]!] });
    expect(plan.mainPending).toBe(false);
    expect(main(plan)).toHaveLength(2);
    expect(plan.laps).toEqual([]);
    expect(
      main(plan).every((c) => c.lengthMm === 1778 + 3353 + 150 + 300),
    ).toBe(true);
  });
});
