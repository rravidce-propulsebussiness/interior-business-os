import { describe, expect, it } from 'vitest';
import {
  reuseStructuralSteel,
  steelPieces,
  type SteelRun,
} from './steel-stock-procurement';
import { generateQuotationBoq } from './construction-boq';
import { calculateSftEstimate } from './sft-quotation';

const line = (
  section: string,
  diameter: number,
  lengthMm: number,
  count = 1,
  stockLengthMm = 12000,
  steelCutLossMm = 0,
) => ({
  section,
  outputs: [
    {
      name: 'TMT',
      material: 'steel',
      diameter,
      quantity: count,
      unit: 'rod',
      stockLengthMm,
      steelCutLossMm,
      steelCuts: [{ lengthMm, count }],
      source: 'Drawing allowance',
    },
  ],
});

describe('shared structural steel procurement', () => {
  it('reduces a generated roof order without reducing lap-inclusive cut steel or concrete', () => {
    const details = calculateSftEstimate({
      rows: [
        {
          kind: 'floor',
          name: 'Ground Floor',
          lengthFeet: '30',
          widthFeet: '25',
          heightFeet: '10',
          ratePerSqft: '1850',
        },
      ],
      materialIds: [],
    });
    const generated = generateQuotationBoq({
      details,
      splitBeamSlab: true,
      design: {
        columns: [],
        beams: [
          {
            label: 'B1',
            widthIn: 9,
            depthIn: 15,
            bars: '4-20+2-16',
            stirrupDia: 8,
            stirrupSpacingIn: 6,
            runFeet: [80],
            countsByFloor: [4],
          },
        ],
        settings: {
          slabThicknessIn: 5,
          slabMainDia: 10,
          slabMainSpacingIn: 6,
          slabDistDia: 8,
          slabDistSpacingIn: 6,
        },
      },
    });
    const roof = generated.lines.filter((row) =>
      ['quote-beams', 'quote-slab'].includes(row.kind),
    );
    const shared = reuseStructuralSteel(roof, ['Ground Floor']);
    const outputs = roof
      .flatMap((row) => row.outputs)
      .filter((output) => output.material === 'steel');
    expect(outputs.every((output) => output.steelCuts?.length)).toBe(true);
    const net = outputs.reduce(
      (sum, output) =>
        sum +
        output.steelCuts!.reduce(
          (n, cut) =>
            n +
            (((cut.lengthMm * cut.count) / 1000) * output.diameter! ** 2) / 162,
          0,
        ),
      0,
    );
    const after = shared
      .flatMap((row) => row.outputs)
      .filter((output) => output.material === 'steel');
    expect(
      after.reduce((sum, output) => sum + (output.installedWeightKg ?? 0), 0),
    ).toBeCloseTo(net, 1);
    expect(
      after.reduce((sum, output) => sum + (output.weightKg ?? 0), 0),
    ).toBeLessThan(
      outputs.reduce((sum, output) => sum + (output.weightKg ?? 0), 0),
    );
    expect(
      shared
        .flatMap((row) => row.outputs)
        .filter((output) => output.material !== 'steel'),
    ).toEqual(
      roof
        .flatMap((row) => row.outputs)
        .filter((output) => output.material !== 'steel'),
    );
  });
  it('charges a rod once and reuses its individual remnant in another member', () => {
    const rows = reuseStructuralSteel(
      [line('Foundation', 16, 8000), line('Foundation', 16, 3500)],
      ['Foundation'],
    );
    expect(rows.map((row) => row.outputs[0]!.quantity)).toEqual([1, 0]);
    expect(rows[1]!.outputs[0]).toMatchObject({
      installedWeightKg: 5.53,
      weightKg: 0,
    });
    expect(rows[1]!.outputs[0]!.source).toContain('closing 0.50 m');
  });
  it('carries stock forward without borrowing from future floors or other diameters', () => {
    const rows = reuseStructuralSteel(
      [line('GF', 16, 8000), line('GF', 12, 3500), line('FF', 16, 3500)],
      ['GF', 'FF'],
    );
    expect(rows.map((row) => row.outputs[0]!.quantity)).toEqual([1, 1, 0]);
    const future = reuseStructuralSteel(
      [line('GF', 16, 3500), line('FF', 16, 10000)],
      ['GF', 'FF'],
    );
    expect(future.map((row) => row.outputs[0]!.quantity)).toEqual([1, 1]);
  });
  it('does not join two short offcuts into a longer unspliced piece', () => {
    const rows = reuseStructuralSteel(
      [line('GF', 16, 8000, 2), line('FF', 16, 6000)],
      ['GF', 'FF'],
    );
    expect(rows.map((row) => row.outputs[0]!.quantity)).toEqual([2, 1]);
  });
  it('retains different supplier lengths and deducts every cut loss', () => {
    const rows = reuseStructuralSteel(
      [line('GF', 16, 8000, 1, 12192, 10), line('FF', 16, 4182, 1, 12000, 10)],
      ['GF', 'FF'],
    );
    expect(rows.map((row) => row.outputs[0]!.quantity)).toEqual([1, 1]);
    // The 4,182 mm remnant cannot supply 4,182 mm plus 10 mm kerf.
    const fits = reuseStructuralSteel(
      [line('GF', 16, 8000, 1, 12192, 10), line('FF', 16, 4172, 1, 12000, 10)],
      ['GF', 'FF'],
    );
    expect(fits.map((row) => row.outputs[0]!.quantity)).toEqual([1, 0]);
  });
  it('keeps lap steel in runs longer than stock and never adds laps just for reuse', () => {
    const cuts = steelPieces(19000, 2, 12000, 1000);
    expect(cuts).toEqual([
      { lengthMm: 12000, count: 2 },
      { lengthMm: 8000, count: 2 },
    ]);
    expect(cuts.reduce((sum, cut) => sum + cut.lengthMm * cut.count, 0)).toBe(
      40000,
    );
    expect(steelPieces(8000, 2, 12000, 1000)).toEqual([
      { lengthMm: 8000, count: 2 },
    ]);
    expect(() => steelPieces(19000, 1, 12000)).toThrow('explicit overlap');
  });
  it('buys physical pieces for spliced runs, not just total metres divided by stock', () => {
    const member = line('GF', 8, 19000, 51);
    member.outputs[0]!.steelCuts = steelPieces(19000, 51, 12000, 400);
    const shared = reuseStructuralSteel([member], ['GF']);
    // Both 12 m and 7.4 m pieces need individual rods; never assume a
    // fractional rod can supply another 7.4 m piece without a new splice.
    expect(shared[0]!.outputs[0]!.quantity).toBe(102);
    // `line()` outputs do not declare the fields reuseStructuralSteel adds,
    // so match them structurally as in the remnant-reuse test above.
    expect(shared[0]!.outputs[0]).toMatchObject({
      installedWeightKg: expect.closeTo((51 * 19.4 * 64) / 162, 2),
    });
  });
  it('preserves all cut lengths, rates and installed weight, including zero-purchase members', () => {
    const input = [line('GF', 16, 8000), line('FF', 16, 3500)];
    const original = structuredClone(input);
    const rows = reuseStructuralSteel(input, ['GF', 'FF']);
    expect(input).toEqual(original);
    expect(
      rows.flatMap((row) => row.outputs.map((output) => output.steelCuts)),
    ).toEqual(
      input.flatMap((row) => row.outputs.map((output) => output.steelCuts)),
    );
    expect(rows.map((row) => row.outputs[0]!.quantity)).toEqual([1, 0]);
  });
});

// The fields reuseStructuralSteel fills in are declared optional rather than
// set to `undefined`, which exactOptionalPropertyTypes does not allow.
type RunOutput = ReturnType<typeof line>['outputs'][number] & {
  steelRuns: SteelRun[];
  steelAdditionalLaps?: number;
  steelAdditionalLapMm?: number;
  installedWeightKg?: number;
  order?: string;
};

describe('shorter BOQ beam cuts with additional overlaps', () => {
  const run = (
    lengthMm: number,
    count: number,
    lapMm = 748,
    diameter = 12,
  ): { section: string; outputs: RunOutput[] } => ({
    ...line('Foundation', diameter, lengthMm, count, 12192),
    outputs: [
      {
        ...line('Foundation', diameter, lengthMm, count, 12192).outputs[0]!,
        steelCuts: steelPieces(lengthMm, count, 12192, lapMm),
        steelRuns: [{ lengthMm, count, lapMm }],
      },
    ],
  });
  it('buys fewer rods by splitting intermediate beam runs and adds every extra lap', () => {
    const input = [run(20 * 304.8 + 2 * 748, 36)];
    const before = JSON.stringify(input);
    const output = reuseStructuralSteel(input, ['Foundation'])[0]!.outputs[0]!;
    expect(output.quantity).toBeLessThan(36);
    expect(output.steelAdditionalLaps).toBeGreaterThan(0);
    const cutMm = output.steelCuts.reduce(
      (n, c) => n + c.lengthMm * c.count,
      0,
    );
    expect(cutMm).toBeCloseTo(
      input[0]!.outputs[0]!.steelRuns[0]!.lengthMm * 36 +
        output.steelAdditionalLaps! * 748,
      5,
    );
    expect(output.steelAdditionalLapMm).toBe(output.steelAdditionalLaps! * 748);
    expect(output.installedWeightKg).toBeCloseTo(
      ((cutMm / 1000) * 144) / 162,
      2,
    );
    expect(output.order).toContain('extra overlaps');
    expect(
      output.steelCuts.every((c) => c.lengthMm <= 12192 && c.lengthMm >= 1596),
    ).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });
  it('preserves same-diameter fixed stirrups while replanning main bars', () => {
    const input = run(7600, 36, 500, 8);
    input.outputs[0]!.steelCuts.push({ lengthMm: 500, count: 25 });
    const output = reuseStructuralSteel([input], ['Foundation'])[0]!
      .outputs[0]!;
    expect(
      output.steelCuts
        .filter((c) => c.lengthMm === 500)
        .reduce((n, c) => n + c.count, 0),
    ).toBe(25);
    expect(output.steelAdditionalLaps).toBeGreaterThan(0);
  });
  it('keeps an already efficient unspliced layout instead of adding joints', () => {
    const output = reuseStructuralSteel([run(2000, 6)], ['Foundation'])[0]!
      .outputs[0]!;
    expect(output.quantity).toBe(1);
    expect(output.steelAdditionalLaps ?? 0).toBe(0);
    expect(output.steelCuts).toEqual([{ lengthMm: 2000, count: 6 }]);
  });
  it('reduces the Jashwanth plinth order without hiding added overlap steel', () => {
    const rows = [
      [2, 60.5],
      [6, 20],
      [1, 11.5],
      [1, 5.5],
      [1, 6.5],
    ];
    const input = rows.map(([count, feet]) =>
      run(feet! * 304.8 + 2 * 748, count! * 6),
    );
    const result = reuseStructuralSteel(input, ['Foundation']);
    expect(result.reduce((n, l) => n + l.outputs[0]!.quantity, 0)).toBeLessThan(
      63,
    );
    const extraMm = result.reduce(
      (n, l) => n + (l.outputs[0]!.steelAdditionalLapMm ?? 0),
      0,
    );
    const cutMm = result
      .flatMap((l) => l.outputs[0]!.steelCuts)
      .reduce((n, c) => n + c.lengthMm * c.count, 0);
    expect(cutMm).toBeCloseTo(591429.6 + extraMm, 4);
    expect(extraMm).toBeGreaterThan(0);
    expect(
      reuseStructuralSteel(result, ['Foundation']).map(
        (l) => l.outputs[0]!.quantity,
      ),
    ).toEqual(result.map((l) => l.outputs[0]!.quantity));
  });
});
