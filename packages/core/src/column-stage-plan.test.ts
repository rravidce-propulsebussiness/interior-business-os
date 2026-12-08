import { describe, expect, it } from 'vitest';
import {
  planColumnStage,
  stageColumnAutomatic,
  normalizeStructuralSettings,
  normalizeConcreteMix,
  normalizeDesign,
  newFootingType,
  allocateColumnStock,
  columnTensionLapMm,
  columnDevelopmentUnroundedMm,
  generateQuotationBoq,
  type ColumnStageInput,
  type DesignColumnType,
} from './construction-boq';
import { calculateSftEstimate } from './sft-quotation';

const floors = ['Ground Floor', 'First Floor', 'Second Floor'].map(
  (name, i) => ({
    name,
    heightFeet: [11, 12.5, 11.5][i]!,
    areaSqft: 1000,
    lengthFeet: 25,
    widthFeet: 40,
  }),
);
const row = (stage: string, label = 'C1', count = 2): DesignColumnType => ({
  stage,
  label,
  count,
  floors: 0,
  widthIn: 12,
  depthIn: 12,
  bars: '4-12',
  tieDia: 8,
  tieSpacingIn: 6,
  footingLengthFeet: 5,
  footingWidthFeet: 5,
  footingThicknessIn: 24,
  footingBarDia: 12,
  footingBarSpacingIn: 6,
});
const settings = normalizeStructuralSettings({
  foundationDepthFeet: 6,
  plinthHeightFeet: 1,
  beamDepthIn: 12,
  coverFootingMm: 50,
  coverColumnMm: 40,
  topStarters: 0,
});
const input = (
  columns: DesignColumnType[] = [
    'Foundation',
    ...floors.map((f) => f.name),
  ].map((stage) => row(stage)),
): ColumnStageInput => ({
  columns,
  floors: floors.map((floor) => ({ ...floor })),
  footings: [
    {
      ...newFootingType(0),
      label: 'F1',
      count: 2,
      columnRefs: 'C1',
      lengthFeet: 5,
      widthFeet: 5,
      thicknessIn: 24,
    },
  ],
  beams: [],
  settings: { ...settings },
  concreteMix: normalizeConcreteMix({ defaultGrade: 25 }),
  steelGrade: 'Fe500',
  stockMm: 12000,
  cutLossMm: 0,
});
const main = (p: ReturnType<typeof planColumnStage>) =>
  p.cuts.filter((c) => /-G\d+$/.test(c.mark));

describe('explicit overlap and coupler connections', () => {
  it('defaults to overlap and never silently substitutes couplers when overlap does not fit', () => {
    const data = input([row('Foundation')]);
    data.columns[0]!.bars = '6-16';
    data.steelGrade = 'Fe550';
    data.concreteMix = normalizeConcreteMix({ defaultGrade: 20 });
    const plan = planColumnStage(data, data.columns[0]!);
    expect(plan.couplers).toEqual([]);
    expect(main(plan)).toEqual([]);
    expect(
      plan.issues.some((i) => i.message.includes('overlap selected')),
    ).toBe(true);
    expect(
      plan.issues.some((i) => i.message.includes('no couplers are included')),
    ).toBe(true);
  });
  it('applies IS 456 cover and specified adverse lap factors without permitting a smaller lap', () => {
    expect(columnDevelopmentUnroundedMm(16, 20, 550)).toBeCloseTo(996.875);
    expect(columnTensionLapMm(16, 20, 415, 28)).toBe(1054);
    expect(columnTensionLapMm(16, 20, 550)).toBe(997);
    expect(columnTensionLapMm(16, 20, 550, 28)).toBe(1396);
    expect(columnTensionLapMm(16, 20, 550, 40, 2)).toBe(1994);
    expect(
      normalizeDesign({
        columns: [
          {
            ...row('Foundation'),
            bbs: {
              spliceMethod: 'coupler',
              couplerLevelMm: 1000,
              couplerLevelsMm: [1000, 1300],
              couplerExtraMm: 0,
              couplerSpecification: 'IS16172 Type H Fe550',
              lapConditionFactor: 2,
            },
          },
        ],
        footings: [],
        beams: [],
        plinthRunFeet: 0,
      })!.columns[0]!.bbs,
    ).toMatchObject({
      spliceMethod: 'coupler',
      couplerLevelsMm: [1000, 1300],
      couplerExtraMm: 0,
      lapConditionFactor: 2,
    });
  });
  it('uses effective depth and distinguishes one overlap from the full staggered envelope', () => {
    const data = input([row('Foundation')]);
    Object.assign(data.columns[0]!, { widthIn: 9, depthIn: 15, bars: '6-16' });
    data.floors = [{ ...floors[0]!, heightFeet: 10 }];
    data.settings = normalizeStructuralSettings({
      ...settings,
      coverColumnMm: 20,
      beamDepthIn: 15,
    });
    data.steelGrade = 'Fe550';
    data.concreteMix = normalizeConcreteMix({ defaultGrade: 20 });
    expect(
      stageColumnAutomatic(data, data.columns[0]!).resolved.effectiveDepthMm,
    ).toBe(345);
    const message = planColumnStage(data, data.columns[0]!)
      .issues.map((i) => i.message)
      .join(' ');
    expect(message).toContain('1396 mm per bar');
    expect(message).toContain('combined zone of 3211 mm for 2 groups');
    expect(message).toContain('1287 mm is available');
    expect(message).toContain('effective d = 345 mm');
    const estimated = planColumnStage(data, data.columns[0]!, {
      quantityEstimate: true,
    });
    expect(estimated.splices).toEqual([]);
    expect(
      estimated.issues.find((issue) => issue.code === 'outgoing_lap_estimate')
        ?.lapFit,
    ).toEqual({
      stage: 'Ground Floor',
      lapMm: 1396,
      requiredMm: 3211,
      availableMm: 1287,
    });
  });
  it('requires the coupler detail, then counts one coupler per connected bar only in the lower stage', () => {
    const data = input([row('Foundation'), row('Ground Floor')]);
    data.floors = [floors[0]!];
    data.columns[0]!.bbs = { spliceMethod: 'coupler' };
    expect(main(planColumnStage(data, data.columns[0]!))).toEqual([]);
    data.columns[0]!.bbs = {
      spliceMethod: 'coupler',
      couplerLevelMm: 1000,
      couplerExtraMm: 0,
      couplerSpecification: 'IS16172 Type H Fe500',
    };
    const legacy = planColumnStage(data, data.columns[0]!, {
      quantityEstimate: true,
    });
    expect(main(planColumnStage(data, data.columns[0]!))).toEqual([]);
    expect(legacy.splices).toEqual([]);
    expect(main(legacy)).toHaveLength(4);
    expect(main(legacy).every((cut) => cut.estimated)).toBe(true);
    expect(legacy.couplers[0]?.quantity).toBe(8);

    data.columns[0]!.bbs.couplerLevelsMm = [1000, 1299];
    const tooClose = planColumnStage(data, data.columns[0]!, {
      quantityEstimate: true,
    });
    expect(tooClose.splices).toEqual([]);
    expect(tooClose.couplers).toEqual([]);
    expect(main(tooClose)).toEqual([]);
    expect(
      tooClose.issues.some((issue) => issue.message.includes('300 mm')),
    ).toBe(true);

    data.columns[0]!.bbs.couplerLevelsMm = [1000, 1300];
    const lower = planColumnStage(data, data.columns[0]!);
    const upper = planColumnStage(data, data.columns[1]!);
    expect(lower.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(upper.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(lower.couplers).toEqual([
      { diameter: 12, quantity: 8, specification: 'IS16172 Type H Fe500' },
    ]);
    expect(upper.couplers).toEqual([]);
    expect(
      lower.splices.every(
        (s) => s.method === 'coupler' && s.startMm === s.endMm,
      ),
    ).toBe(true);
    expect(lower.splices.map((s) => s.startMm)).toEqual([
      1000, 1300, 1000, 1300,
    ]);
    expect(main(lower)[1]!.lengthMm - main(lower)[0]!.lengthMm).toBe(300);
    expect(main(upper)[0]!.lengthMm - main(upper)[1]!.lengthMm).toBe(300);
    const extra = planColumnStage(
      {
        ...data,
        columns: [
          {
            ...data.columns[0]!,
            bbs: { ...data.columns[0]!.bbs, couplerExtraMm: 20 },
          },
          data.columns[1]!,
        ],
      },
      {
        ...data.columns[0]!,
        bbs: { ...data.columns[0]!.bbs, couplerExtraMm: 20 },
      },
    );
    expect(main(extra)[0]!.lengthMm - main(lower)[0]!.lengthMm).toBe(20);
  });
});

describe('independent column entries by concrete stage', () => {
  it('ends Foundation concrete at plinth and only projects starter steel into Ground Floor', () => {
    const data = input([row('Foundation')]);
    const plan = planColumnStage(data, data.columns[0]!);
    expect(plan.heightMm / 304.8).toBeCloseTo(5);
    expect(plan.concreteCft).toBeCloseTo(10);
    expect(main(plan).reduce((n, c) => n + c.count, 0)).toBe(8);
    expect(plan.splices.every((s) => s.stage === 'Ground Floor')).toBe(true);
    expect(plan.notes.join(' ')).toContain(
      'steel, not additional foundation concrete',
    );
    expect(plan.issues.filter((i) => i.severity !== 'info')).toEqual([]);
  });
  it('takes each separate floor height from Floor Setup', () => {
    const data = input();
    for (const [i, column] of data.columns.slice(1).entries())
      expect(planColumnStage(data, column).heightMm / 304.8).toBeCloseTo(
        floors[i]!.heightFeet,
      );
    const changed = {
      ...data,
      columns: data.columns.map((c) =>
        c.stage === 'First Floor' ? { ...c, widthIn: 13 } : c,
      ),
    };
    expect(
      planColumnStage(changed, changed.columns[2]!).concreteCft,
    ).toBeGreaterThan(planColumnStage(data, data.columns[2]!).concreteCft);
    expect(planColumnStage(changed, changed.columns[0]!).concreteCft).toBe(
      planColumnStage(data, data.columns[0]!).concreteCft,
    );
  });
  it('keeps each column splice group at or below 50% area and alternates column batches within the permitted zone', () => {
    const data = input();
    const foundation = planColumnStage(data, data.columns[0]!);
    expect(foundation.splices).toHaveLength(4);
    for (const batch of [1, 2]) {
      const laps = foundation.splices
        .filter((s) => s.batch === batch)
        .sort((a, b) => a.startMm - b.startMm);
      expect(laps.every((l) => l.areaPercent <= 50)).toBe(true);
      expect(laps[1]!.startMm - laps[0]!.startMm).toBeGreaterThanOrEqual(
        1.3 * (laps[0]!.endMm - laps[0]!.startMm),
      );
      const clear = floors[0]!.heightFeet * 304.8 - 305,
        margin = Math.max(clear / 4, 2 * 12 * 25.4);
      expect(laps[0]!.startMm).toBeGreaterThanOrEqual(margin);
      expect(laps[1]!.endMm).toBeLessThanOrEqual(clear - margin);
    }
    expect(foundation.splices.find((s) => s.batch === 1)!.startMm).not.toBe(
      foundation.splices.find((s) => s.batch === 2)!.startMm,
    );
  });
  it('counts every actual lap and both anchorage extras once, with stock/offcut conservation across stages', () => {
    const data = input(),
      plans = data.columns.map((c) => planColumnStage(data, c));
    expect(
      plans.flatMap((p) => p.issues).filter((i) => i.severity === 'error'),
    ).toEqual([]);
    const foundationAuto = stageColumnAutomatic(data, data.columns[0]!);
    const topAuto = stageColumnAutomatic(data, data.columns.at(-1)!);
    const vertical =
      (settings.foundationDepthFeet + settings.plinthHeightFeet) * 304.8 -
      foundationAuto.resolved.meshOffsetMm! +
      floors.reduce((n, f) => n + f.heightFeet * 304.8, 0);
    const perBar =
      vertical +
      3 * 583 +
      foundationAuto.resolved.baseExtraMm! +
      Math.max(
        topAuto.resolved.roofExtraMm!,
        topAuto.resolved.roofProjectionMm!,
      );
    const cuts = plans.flatMap(main),
      actual = cuts.reduce((n, c) => n + c.lengthMm * c.count, 0);
    expect(actual).toBeGreaterThanOrEqual(perBar * 8);
    expect(actual - perBar * 8).toBeLessThanOrEqual(8 * 4);
    for (const stock of allocateColumnStock(cuts, 12000, 0))
      expect(stock.openingMm + stock.rods * stock.stockMm).toBe(
        stock.installedMm + stock.closingMm + stock.lossMm,
      );
    expect(new Set(cuts.map((c) => c.stage))).toEqual(new Set([0, 1, 2, 3]));
  });
  it.each([true, false])(
    'keeps Foundation columns at plinth in split beam/slab mode %s',
    (splitBeamSlab) => {
      const data = input([row('Foundation')]);
      const details = calculateSftEstimate({
        rows: floors.map((f) => ({
          kind: 'floor',
          name: f.name,
          lengthFeet: '25',
          widthFeet: '40',
          heightFeet: String(f.heightFeet),
          ratePerSqft: '1800',
        })),
        materialIds: [],
        sections: [],
      });
      const result = generateQuotationBoq({
        details,
        settings,
        concreteMix: data.concreteMix,
        steelGrade: 'Fe500',
        splitBeamSlab,
        stageColumns: true,
        design: {
          columns: data.columns,
          footings: data.footings,
          beams: [],
          plinthRunFeet: 0,
        },
      });
      const rows = result.lines.filter((line) => line.kind === 'quote-columns');
      expect(rows.map((r) => r.section)).toEqual(['Foundation']);
      expect(rows[0]!.name).not.toContain('roof');
      expect(
        rows[0]!.outputs.find((output) => output.unit === 'm³')?.quantity,
      ).toBeCloseTo(0.29, 2);
      expect(
        rows
          .flatMap((r) => r.outputs)
          .some(
            (o) => o.unit === 'review' || o.material === 'column_bbs_pending',
          ),
      ).toBe(false);
      expect(
        normalizeDesign({
          columns: [{ ...row('Foundation'), stage: undefined }],
          footings: [],
          beams: [],
          plinthRunFeet: 0,
        })!.columns[0]!.stage,
      ).toBe('Foundation');
    },
  );
  it('reports mismatched adjacent quantities instead of silently repeating or dropping columns', () => {
    const data = input();
    data.columns[1] = { ...data.columns[1]!, count: 1 };
    const plan = planColumnStage(data, data.columns[0]!);
    expect(main(plan)).toEqual([]);
    expect(
      plan.issues.some(
        (i) => i.code === 'outgoing_lap' && i.severity === 'error',
      ),
    ).toBe(true);
    expect(plan.notes.join(' ')).not.toContain('pcs Ø');
  });
  it('gives the actual missing steel grade rather than claiming entered main bars are missing', () => {
    const data = { ...input(), steelGrade: undefined };
    const plan = planColumnStage(data, data.columns[0]!);
    expect(
      plan.issues.some((i) => i.code === 'steel_grade' && i.field === 'steel'),
    ).toBe(true);
    expect(plan.issues.some((i) => i.code === 'main_bars')).toBe(false);
  });
  it('shows needed versus available lap zone when a short-storey splice cannot fit', () => {
    const data = input();
    data.columns = data.columns.map((c) => ({
      ...c,
      bars: '6-16',
      widthIn: 9,
      depthIn: 12,
    }));
    data.concreteMix = normalizeConcreteMix({ defaultGrade: 20 });
    const plan = planColumnStage(data, data.columns[0]!);
    expect(main(plan)).toEqual([]);
    expect(
      plan.issues.some(
        (i) =>
          i.code === 'outgoing_lap' &&
          i.message.includes('need') &&
          i.message.includes('available'),
      ),
    ).toBe(true);
    expect(plan.splices).toEqual([]);
  });
});

it('retains a full stage cut schedule even when the short notes reach their display limit', () => {
  const columns = Array.from({ length: 20 }, (_, i) =>
    row('Foundation', `C${i + 1}`, 1),
  );
  const data = input(columns);
  data.footings[0] = {
    ...data.footings[0]!,
    count: 20,
    columnRefs: columns.map((c) => c.label).join(','),
  };
  const details = calculateSftEstimate({
    rows: floors.map((f) => ({
      kind: 'floor',
      name: f.name,
      lengthFeet: '25',
      widthFeet: '40',
      heightFeet: String(f.heightFeet),
      ratePerSqft: '1800',
    })),
    materialIds: [],
    sections: [],
  });
  const result = generateQuotationBoq({
    details,
    settings,
    concreteMix: data.concreteMix,
    steelGrade: 'Fe500',
    splitBeamSlab: true,
    design: { columns, footings: data.footings, beams: [], plinthRunFeet: 0 },
  });
  const line = result.lines.find((line) => line.kind === 'quote-columns')!;
  expect(line.notes.length).toBeLessThanOrEqual(2000);
  expect(line.columnSplices).toContainEqual(
    expect.objectContaining({
      column: 'C20',
      stage: 'Ground Floor',
      method: 'overlap',
    }),
  );
  expect(line.columnCuts?.some((cut) => cut.mark.includes(':C20-'))).toBe(true);
  expect(
    line.columnCuts
      ?.filter((cut) => !cut.mark.endsWith('-R') && !cut.mark.endsWith('-X'))
      .reduce((n, cut) => n + cut.count, 0),
  ).toBe(80);
  expect(line.outputs.some((output) => output.unit === 'review')).toBe(false);
});

it('applies saved column heights and cut edits before steel procurement', () => {
  const data = input();
  const automatic = planColumnStage(data, data.columns[0]!);
  const design = normalizeDesign({
    columns: [
      {
        ...data.columns[0],
        heightFeet: 6.25,
        cutOverrides: {
          'B1-G1:12': { count: 7, lengthMm: 3125.5 },
          'B1-R:8': { count: 0 },
          'B2-G1:12': { lengthMm: 13000 },
        },
      },
      ...data.columns.slice(1),
    ],
    footings: data.footings,
    beams: data.beams,
    plinthRunFeet: 0,
  })!;
  const edited = planColumnStage(
    { ...data, columns: design.columns },
    design.columns[0]!,
  );
  expect(edited.heightMm / 304.8).toBeCloseTo(6.25);
  expect(edited.concreteCft).toBeCloseTo(12.5);
  expect(edited.concreteCft).not.toBe(automatic.concreteCft);
  expect(edited.cuts.find((cut) => cut.mark.endsWith('-B1-G1'))).toMatchObject({
    count: 7,
    lengthMm: 3125.5,
  });
  expect(edited.cuts.find((cut) => cut.mark.endsWith('-B1-R'))?.count).toBe(0);
  expect(design.columns[0]?.cutOverrides?.['B2-G1:12']).toBeUndefined();

  const details = calculateSftEstimate({
    rows: floors.map((f) => ({
      kind: 'floor',
      name: f.name,
      lengthFeet: '25',
      widthFeet: '40',
      heightFeet: String(f.heightFeet),
      ratePerSqft: '1800',
    })),
    materialIds: [],
    sections: [],
  });
  const result = generateQuotationBoq({
    details,
    settings,
    concreteMix: data.concreteMix,
    steelGrade: 'Fe500',
    floors,
    splitBeamSlab: true,
    design,
  });
  const line = result.lines.find(
    (entry) => entry.kind === 'quote-columns' && entry.section === 'Foundation',
  )!;
  const steel = line.outputs.find((output) => output.name === '12 mm TMT')!;
  expect(steel.steelCuts).toContainEqual({ count: 7, lengthMm: 3125.5 });
  expect(steel.quantity).toBeGreaterThan(0);
  expect(
    line.outputs
      .flatMap((output) => output.steelCuts ?? [])
      .every((cut) => cut.count > 0),
  ).toBe(true);
});

it('counts two rings per concrete level with independent cutting lengths', () => {
  const singleRing: DesignColumnType = {
    ...row('Foundation', 'C1', 1),
    heightFeet: 7,
    bbs: { crossTieCount: 1 },
  };
  const single = planColumnStage(input([singleRing]), singleRing);
  const doubleRing = normalizeDesign({
    columns: [
      {
        ...singleRing,
        ringsPerLevel: 2,
        cutOverrides: { 'B1-R2:8': { lengthMm: 800 } },
      },
    ],
  })!.columns[0]!;
  const double = planColumnStage(input([doubleRing]), doubleRing);
  const ring1 = single.cuts.find((cut) => cut.mark.endsWith('-B1-R'))!;
  expect(ring1.count).toBe(15);
  expect(double.cuts).toContainEqual(ring1);
  expect(double.cuts).toContainEqual({
    ...ring1,
    mark: 'Foundation:C1-B1-R2',
    lengthMm: 800,
  });
  expect(double.cuts.find((cut) => cut.mark.endsWith('-B1-X'))?.count).toBe(15);
  const [stock] = allocateColumnStock(
    double.cuts.filter((cut) => cut.diameter === 8),
    12000,
    0,
  );
  const [oldStock] = allocateColumnStock(
    single.cuts.filter((cut) => cut.diameter === 8),
    12000,
    0,
  );
  expect(stock!.installedMm - oldStock!.installedMm).toBe(15 * 800);
});

it('uses equivalent main-bar rows across adjacent stages without inventing a transition error', () => {
  const data = input();
  data.columns[1] = { ...data.columns[1]!, bars: '2-12+2-12' };
  const plan = planColumnStage(data, data.columns[0]!);
  expect(plan.issues.some((issue) => issue.code === 'outgoing_lap')).toBe(
    false,
  );
  expect(main(plan).length).toBeGreaterThan(0);
});

it('ends a G+4 quote at the fourth-floor roof with adjustable projection and no outgoing lap', () => {
  const names = [
    'Ground Floor',
    'First Floor',
    'Second Floor',
    'Third Floor',
    'Fourth Floor',
  ];
  const data = input(['Foundation', ...names].map((stage) => row(stage)));
  data.floors = names.map((name) => ({ ...floors[0]!, name }));
  const top = data.columns.at(-1)!;
  const plan = planColumnStage(data, top);
  expect(plan.splices).toEqual([]);
  expect(plan.issues.filter((i) => i.severity === 'error')).toEqual([]);
  expect(plan.automatic.resolved.roofProjectionMm).toBe(1067);
  expect(plan.notes.join(' ')).toContain('no outgoing lap');
  expect(plan.notes.join(' ')).toContain('Incoming laps');
  const adjusted = planColumnStage(data, {
    ...top,
    bbs: { roofProjectionMm: 1219 },
  });
  expect(
    main(adjusted).map(
      (c) => c.lengthMm - main(plan).find((p) => p.mark === c.mark)!.lengthMm,
    ),
  ).toEqual([152, 152, 152, 152]);
  expect(adjusted.heightMm).toBe(plan.heightMm);
  expect(adjusted.concreteCft).toBe(plan.concreteCft);
  expect(
    normalizeDesign({
      columns: [{ ...top, bbs: { roofProjectionMm: 1219 } }],
      footings: [],
      beams: [],
      plinthRunFeet: 0,
    })!.columns[0]!.bbs?.roofProjectionMm,
  ).toBe(1219);
});

describe('BOQ quantity allowances separate from splice validation', () => {
  const estimateInput = () => {
    const data = input(
      ['Foundation', 'Ground Floor', 'First Floor'].map((stage) => ({
        ...row(stage),
        widthIn: 9,
        depthIn: 15,
        bars: '6-16',
      })),
    );
    data.floors = floors.slice(0, 2).map((f) => ({ ...f, heightFeet: 10 }));
    data.settings = normalizeStructuralSettings({
      ...settings,
      coverColumnMm: 20,
      beamDepthIn: 15,
    });
    data.concreteMix = normalizeConcreteMix({ defaultGrade: 20 });
    data.steelGrade = 'Fe550';
    return data;
  };
  it('retains all 68 x 16 mm and 12 x 12 mm bar positions for the entered 14 foundation columns', () => {
    const data = estimateInput();
    data.columns = [
      { ...row('Foundation', 'C1', 4), widthIn: 9, depthIn: 15, bars: '6-16' },
      { ...row('Foundation', 'C2', 6), widthIn: 9, depthIn: 15, bars: '6-16' },
      {
        ...row('Foundation', 'C3', 2),
        widthIn: 9,
        depthIn: 12,
        bars: '4-16,2-12',
      },
      { ...row('Foundation', 'C4', 2), widthIn: 9, depthIn: 9, bars: '4-12' },
    ];
    data.footings = data.columns.map((column, i) => ({
      ...data.footings[0]!,
      label: 'F' + i,
      columnRefs: column.label,
      count: column.count,
    }));
    const plans = data.columns.map((c) =>
      planColumnStage(data, c, { quantityEstimate: true }),
    );
    const cuts = plans.flatMap(main);
    expect(
      cuts.filter((c) => c.diameter === 16).reduce((n, c) => n + c.count, 0),
    ).toBe(68);
    expect(
      cuts.filter((c) => c.diameter === 12).reduce((n, c) => n + c.count, 0),
    ).toBe(12);
    expect(
      cuts.every(
        (c) => c.estimated && c.lengthMm > 0 && c.lengthMm <= data.stockMm,
      ),
    ).toBe(true);
    expect(plans.flatMap((p) => p.splices)).toEqual([]);
    expect(
      plans.flatMap((p) => p.issues).filter((i) => i.severity === 'error'),
    ).toEqual([]);
    expect(
      plans.every((p) =>
        p.issues.some((i) => i.code === 'outgoing_lap_estimate'),
      ),
    ).toBe(true);
    expect(plans.flatMap((p) => p.couplers)).toEqual([]);
    expect(main(planColumnStage(data, data.columns[0]!))).toEqual([]);
  });
  it('counts every lap once across entered stages and conserves purchased stock and offcuts', () => {
    const data = estimateInput();
    const plans = data.columns.map((c) =>
      planColumnStage(data, c, { quantityEstimate: true }),
    );
    expect(
      plans.flatMap((p) => p.issues).filter((i) => i.severity === 'error'),
    ).toEqual([]);
    const foundation = plans[0]!.automatic.resolved;
    const roof = plans.at(-1)!.automatic.resolved;
    const perBar =
      (data.settings.foundationDepthFeet + data.settings.plinthHeightFeet) *
        304.8 -
      foundation.meshOffsetMm! +
      data.floors.reduce((n, f) => n + f.heightFeet * 304.8, 0) +
      foundation.baseExtraMm! +
      2 * 1396 +
      Math.max(roof.roofExtraMm!, roof.roofProjectionMm!);
    const cuts = plans.flatMap(main);
    const total = cuts.reduce((n, c) => n + c.count * c.lengthMm, 0);
    expect(total).toBeGreaterThanOrEqual(perBar * 12);
    expect(total - perBar * 12).toBeLessThanOrEqual(12 * 3);
    for (const stock of allocateColumnStock(
      plans.flatMap((p) => p.cuts),
      12000,
      0,
    ))
      expect(stock.openingMm + stock.rods * stock.stockMm).toBe(
        stock.installedMm + stock.closingMm + stock.lossMm,
      );
  });
  it('keeps a fitting schedule identical and never converts missing dimensions or unspecified couplers into estimates', () => {
    const valid = input();
    expect(
      planColumnStage(valid, valid.columns[0]!, { quantityEstimate: true }),
    ).toEqual(planColumnStage(valid, valid.columns[0]!));
    const missing = estimateInput();
    missing.footings = [];
    expect(
      main(
        planColumnStage(missing, missing.columns[0]!, {
          quantityEstimate: true,
        }),
      ),
    ).toEqual([]);
    const coupler = estimateInput();
    coupler.columns[0]!.bbs = { spliceMethod: 'coupler' };
    expect(
      main(
        planColumnStage(coupler, coupler.columns[0]!, {
          quantityEstimate: true,
        }),
      ),
    ).toEqual([]);
  });
});

it('automatically resolves a mixed-diameter layout that first-fit packing could not fit', () => {
  const data = input([row('Foundation')]);
  data.columns[0]!.bars = '4-16,2-20';
  data.floors = [{ ...floors[0]!, heightFeet: 16 }];
  data.concreteMix = normalizeConcreteMix({ defaultGrade: 30 });
  const plan = planColumnStage(data, data.columns[0]!);
  expect(plan.issues.filter((i) => i.severity === 'error')).toEqual([]);
  expect(plan.splices).toHaveLength(4);
  expect(plan.splices.every((s) => s.areaPercent === 50)).toBe(true);
  expect(main(plan).some((c) => c.estimated)).toBe(false);
  expect(main(plan).reduce((n, c) => n + c.count, 0)).toBe(12);
});

it('searches splice levels to fit short stock instead of rejecting the higher column batch', () => {
  const data = input([row('Foundation')]);
  data.floors = [{ ...floors[0]!, heightFeet: 16 }];
  data.stockMm = 5000;
  const plan = planColumnStage(data, data.columns[0]!);
  expect(plan.issues.filter((i) => i.severity === 'error')).toEqual([]);
  expect(main(plan).reduce((n, c) => n + c.count, 0)).toBe(8);
  expect(
    main(plan).every(
      (c) => !c.estimated && c.lengthMm <= 5000 && c.lengthMm > 0,
    ),
  ).toBe(true);
  expect(plan.splices).toHaveLength(4);
});

describe('alternating lap groups by floor', () => {
  const alternateInput = (concreteGrade: number) => {
    const data = input();
    data.floors = data.floors.map((floor) => ({ ...floor, heightFeet: 10 }));
    data.settings = { ...data.settings, coverColumnMm: 20, beamDepthIn: 15 };
    data.steelGrade = 'Fe550';
    data.concreteMix = normalizeConcreteMix({ defaultGrade: concreteGrade });
    for (const column of data.columns)
      Object.assign(column, { widthIn: 13, depthIn: 15, bars: '6-16' });
    data.columns[0]!.bbs = { alternateLapFloors: true };
    return data;
  };

  it('cuts the continuing group once and assigns each new piece to its splice floor', () => {
    const data = alternateInput(25);
    const plans = data.columns.map((column) => planColumnStage(data, column));
    const laps = plans
      .flatMap((plan) => plan.splices)
      .sort(
        (a, b) =>
          data.floors.findIndex((f) => f.name === a.stage) -
          data.floors.findIndex((f) => f.name === b.stage),
      );
    expect(laps.map((lap) => [lap.stage, lap.group, lap.areaPercent])).toEqual([
      ['Ground Floor', 1, 50],
      ['First Floor', 2, 50],
      ['Second Floor', 1, 50],
    ]);
    expect(laps.every((lap) => lap.startMm >= 690 && lap.endMm <= 1977)).toBe(
      true,
    );
    const mainByStage = plans.map((plan) =>
      plan.cuts.filter((cut) => cut.continuation),
    );
    expect(
      mainByStage.map((cuts) =>
        cuts.map((cut) => [cut.count, cut.continuation]),
      ),
    ).toEqual([
      [
        [6, { floor: 'Ground Floor', lap: true }],
        [6, { floor: 'First Floor', lap: true }],
      ],
      [[6, { floor: 'Second Floor', lap: true }]],
      [[6, { floor: 'Second Floor', lap: false }]],
      [[6, { floor: 'Second Floor', lap: false }]],
    ]);
    expect(mainByStage[0]![1]!.lengthMm - mainByStage[0]![0]!.lengthMm).toBe(
      3048,
    );
    expect(
      mainByStage.flat().every((cut) => cut.lengthMm <= data.stockMm),
    ).toBe(true);
    const groundRings = plans[1]!.cuts.find((cut) => cut.mark.endsWith('-R'))!;
    expect(groundRings.count).toBe(
      2 *
        (1 +
          Math.ceil(laps[0]!.startMm / 152.4) +
          Math.ceil(1197 / 100) +
          Math.ceil((3048 - laps[0]!.endMm) / 152.4)),
    );
  });

  it('retains BOQ quantities without emitting splice positions if even one group cannot fit', () => {
    const data = alternateInput(20);
    for (const col of data.columns) {
      const estimated = planColumnStage(data, col, { quantityEstimate: true });
      expect(estimated.splices).toEqual([]);
      expect(main(estimated).length).toBeGreaterThan(0);
      expect(main(estimated).every((cut) => cut.estimated)).toBe(true);
      expect(estimated.issues).toContainEqual(
        expect.objectContaining({
          code: 'alternate_lap_unresolved',
          message: expect.stringContaining('one lap needs 1396 mm'),
        }),
      );
      expect(main(planColumnStage(data, col))).toEqual([]);
    }
  });

  it('rejects a continuing bar that cannot be cut from the selected stock', () => {
    const data = alternateInput(25);
    data.stockMm = 4500;
    const plan = planColumnStage(data, data.columns[0]!);
    expect(plan.splices).toEqual([]);
    expect(plan.cuts.some((cut) => cut.continuation)).toBe(false);
    expect(plan.issues).toContainEqual(
      expect.objectContaining({
        code: 'alternate_lap_unresolved',
        message: expect.stringContaining('available stock lengths'),
      }),
    );
  });
});

describe('entered column ring spacing for BOQ takeoff', () => {
  it('counts 13 rings over six feet without extending them along starter projections', () => {
    const data = input();
    data.settings.foundationDepthFeet = 5;
    data.settings.plinthHeightFeet = 2;
    data.footings[0]!.thicknessIn = 12;
    const column = data.columns[0]!;
    for (const entry of data.columns) {
      entry.bars = '6-16';
      entry.widthIn = 9;
      entry.depthIn = 15;
    }
    data.steelGrade = 'Fe550';
    data.concreteMix = normalizeConcreteMix({ defaultGrade: 20 });
    const plan = planColumnStage(data, column, { quantityEstimate: true });
    const rings = plan.cuts.filter((c) => c.mark.endsWith('-R'));
    expect(rings.reduce((n, c) => n + c.count, 0)).toBe(13 * column.count);
    expect(main(plan).length).toBeGreaterThan(0);
    expect(main(plan).some((c) => c.lengthMm > 6 * 304.8)).toBe(true);
    column.bbs = { lapMm: 1800, jointDepthMm: 500 };
    const longerLap = planColumnStage(data, column, { quantityEstimate: true });
    expect(longerLap.cuts.filter((c) => c.mark.endsWith('-R'))).toEqual(rings);
    expect(
      longerLap.cuts
        .filter((c) => c.mark.endsWith('-X'))
        .reduce((n, c) => n + c.count, 0),
    ).toBe(0);
    column.bbs = { ...column.bbs, crossTieCount: 1 };
    const specified = planColumnStage(data, column, { quantityEstimate: true });
    expect(
      specified.cuts
        .filter((c) => c.mark.endsWith('-X'))
        .reduce((n, c) => n + c.count, 0),
    ).toBe(13 * column.count);
  });
  it.each([
    [10, 21],
    [20, 41],
  ])(
    'uses %s feet at six inches as %s rings per column with unplaced laps',
    (height, expected) => {
      const data = input();
      data.floors[0] = { ...data.floors[0]!, heightFeet: height };
      data.columns[0]!.bbs = { lapMm: 1500 };
      const column = data.columns[1]!;
      const plan = planColumnStage(data, column, { quantityEstimate: true });
      expect(
        plan.cuts
          .filter((c) => c.mark.endsWith('-R'))
          .reduce((n, c) => n + c.count, 0),
      ).toBe(expected * column.count);
    },
  );
  it('limits link spacing to 100 mm over placed laps and uses entered spacing elsewhere', () => {
    const data = input();
    const foundation = planColumnStage(data, data.columns[0]!);
    expect(foundation.splices).toHaveLength(4);
    const ground = data.columns[1]!;
    const plan = planColumnStage(data, ground);
    const ringCuts = plan.cuts.filter((cut) => cut.mark.endsWith('-R'));
    expect(ringCuts).toHaveLength(2);
    for (const [index, cut] of ringCuts.entries()) {
      const [first, second] = foundation.splices.filter(
        (s) => s.batch === index + 1,
      );
      expect(cut.count).toBe(
        1 +
          Math.ceil(first!.startMm / 152.4) +
          Math.ceil((first!.endMm - first!.startMm) / 100) +
          Math.ceil((second!.startMm - first!.endMm) / 152.4) +
          Math.ceil((second!.endMm - second!.startMm) / 100) +
          Math.ceil((plan.heightMm - second!.endMm) / 152.4),
      );
    }

    ground.tieSpacingIn = 3;
    const tight = planColumnStage(data, ground);
    expect(
      tight.cuts
        .filter((cut) => cut.mark.endsWith('-R'))
        .map((cut) => cut.count),
    ).toEqual([45, 45]);
  });
});
