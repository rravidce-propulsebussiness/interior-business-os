import { describe, expect, it } from 'vitest';
import {
  automaticColumnBbs,
  columnAnchorageExtraMm,
  columnCrossTieFormula,
  columnJointDepthMm,
  normalizeColumnBbs,
  normalizeDesign,
  columnReferenceMatches,
  DEFAULT_STRUCTURAL_SETTINGS,
  normalizeConcreteMix,
  newFootingType,
  parseBars,
  type DesignColumnType,
  type StructuralSettings,
} from './construction-boq';
import { footingMeshStartMm } from './footing-takeoff';

const footing = {
  ...newFootingType(0),
  label: 'F1',
  count: 12,
  columnRefs: 'C1-C12',
  lengthFeet: 5,
  widthFeet: 5,
  thicknessIn: 24,
  bottomBendIn: 12,
  reinforcement: [
    {
      layer: 'bottom' as const,
      direction: 'both' as const,
      dia: 12,
      spacingIn: 6,
    },
  ],
};
const column: DesignColumnType = {
  label: 'C1-12',
  count: 12,
  floors: 0,
  widthIn: 9,
  depthIn: 12,
  bars: '4-12',
  tieDia: 8,
  tieSpacingIn: 6,
  footingLengthFeet: 5,
  footingWidthFeet: 5,
  footingThicknessIn: 24,
  footingBarDia: 12,
  footingBarSpacingIn: 6,
};
const settings: StructuralSettings = {
  ...DEFAULT_STRUCTURAL_SETTINGS,
  foundationDepthFeet: 6,
  coverFootingMm: 50,
  coverColumnMm: 40,
  beamDepthIn: 12,
};
const calculate = (col = column, s = settings, f = footing) =>
  automaticColumnBbs({
    column: col,
    bars: parseBars(col.bars),
    footings: [f],
    beams: [],
    settings: s,
    concreteMix: normalizeConcreteMix({ defaultGrade: 20 }),
    steelGrade: 'Fe500',
    floorCount: 2,
  });

describe('automatic column BOQ defaults', () => {
  it('uses entered beam depths per floor and retains accurate feet-to-mm overrides', () => {
    const beam = {
      label: 'B1',
      count: 1,
      widthIn: 9,
      depthIn: 9,
      bars: '4-12',
      stirrupDia: 8,
      stirrupSpacingIn: 6,
      runFeet: [20, 0],
    };
    expect(columnJointDepthMm([beam], settings, 0)).toBe(229);
    expect(columnJointDepthMm([beam], settings, 1)).toBe(305);
    expect(
      normalizeColumnBbs({ footingBottomDepthMm: 1828.8 }).footingBottomDepthMm,
    ).toBe(1828.8);
  });
  it('calculates linked footing, site depth, mesh, anchorage, laps, rings and cross-ties without overrides', () => {
    const result = calculate();
    expect(result.footing?.label).toBe('F1');
    expect(result.resolved).toMatchObject({
      meshOffsetMm: 74,
      jointDepthMm: 305,
      baseExtraMm: 145,
      roofExtraMm: 415,
      lapMm: 680,
      ringCutLengthMm: 865,
      crossTieCount: 0,
      crossTieCutLengthMm: 0,
    });
    expect(result.invalid).toBe(false);
    expect(result.resolved.footingBottomDepthMm).toBeCloseTo(1828.8);
    expect(result.provisional).toBe(false);
    expect(column.bbs).toBeUndefined();
  });
  it('deducts existing embedment instead of adding a full development length twice', () => {
    expect(columnAnchorageExtraMm(680, 535.6)).toBe(145);
    expect(columnAnchorageExtraMm(680, 750)).toBe(0);
    expect(
      calculate(column, settings, { ...footing, thicknessIn: 36 }).resolved
        .baseExtraMm,
    ).toBe(0);
  });
  it('preserves explicit zero and drawing overrides while enforcing the minimum lap', () => {
    expect(
      calculate({
        ...column,
        bbs: {
          baseExtraMm: 0,
          roofExtraMm: 900,
          lapMm: 100,
          crossTieCount: 0,
          ringCutLengthMm: 1100,
        },
      }).resolved,
    ).toMatchObject({
      baseExtraMm: 0,
      roofExtraMm: 900,
      lapMm: 680,
      crossTieCount: 0,
      ringCutLengthMm: 1100,
    });
    expect(calculate({ ...column, bbs: { lapMm: 1000 } }).resolved.lapMm).toBe(
      1000,
    );
  });
  it('counts crossing mesh courses once regardless of Both ways or separate direction rows', () => {
    const split = {
      ...footing,
      reinforcement: [
        {
          layer: 'bottom' as const,
          direction: 'length' as const,
          dia: 12,
          spacingIn: 6,
        },
        {
          layer: 'bottom' as const,
          direction: 'width' as const,
          dia: 12,
          spacingIn: 6,
        },
        {
          layer: 'bottom' as const,
          direction: 'width' as const,
          dia: 10,
          spacingIn: 6,
        },
      ],
    };
    expect(footingMeshStartMm(footing, 50)).toBe(74);
    expect(footingMeshStartMm(split, 50)).toBe(74);
    expect(
      footingMeshStartMm(
        { ...split, reinforcement: [split.reinforcement[0]!] },
        50,
      ),
    ).toBeUndefined();
  });
  it('identifies impossible saved depth units and incomplete mesh instead of treating them as valid zero steel', () => {
    const result = calculate({ ...column, bbs: { footingBottomDepthMm: 6 } });
    expect(result.invalid).toBe(true);
    expect(result.notes.join(' ')).toContain('Check units');
    const empty = { ...footing, reinforcement: [] };
    expect(
      calculate(column, settings, empty).resolved.baseExtraMm,
    ).toBeUndefined();
  });
  it('does not manufacture bar sizes and spacing from an empty saved mesh row', () => {
    const design = normalizeDesign({
      footings: [
        {
          ...footing,
          reinforcement: [
            { layer: 'bottom', direction: 'both', dia: 0, spacingIn: 0 },
          ],
        },
      ],
    });
    const saved = design!.footings[0]!;
    expect(saved.reinforcement?.[0]).toMatchObject({ dia: 0, spacingIn: 0 });
    expect(footingMeshStartMm(saved, 50)).toBeUndefined();
  });
  it('excludes unentered cross-ties for six and eight main bars', () => {
    for (const bars of ['6-12', '8-12']) {
      const result = calculate({ ...column, bars });
      expect(result.resolved).toMatchObject({
        crossTieCount: 0,
        crossTieCutLengthMm: 0,
      });
      expect(result.notes.join(' ')).toContain('not specified; excluded');
    }
  });
  it('keeps explicitly specified cross-ties and calculates their hook allowance', () => {
    expect(
      calculate({ ...column, bars: '6-12', bbs: { crossTieCount: 1 } })
        .resolved,
    ).toMatchObject({ crossTieCount: 1, crossTieCutLengthMm: 271 });
    expect(
      calculate({
        ...column,
        bars: '6-12',
        bbs: { crossTieCount: 2, crossTieCutLengthMm: 350 },
      }).resolved,
    ).toMatchObject({ crossTieCount: 2, crossTieCutLengthMm: 350 });
    expect(
      calculate({ ...column, bars: '6-12', bbs: { crossTieCount: 0 } }).resolved
        .crossTieCount,
    ).toBe(0);
    expect(
      columnCrossTieFormula(300, 400, 40, 8, [{ dia: 12, count: 5 }]),
    ).toBeUndefined();
  });
  it('does not silently select one of multiple matching footing types', () => {
    const result = automaticColumnBbs({
      column,
      bars: parseBars(column.bars),
      footings: [footing, { ...footing, label: 'F2' }],
      beams: [],
      settings,
      concreteMix: normalizeConcreteMix({}),
      steelGrade: 'Fe500',
      floorCount: 2,
    });
    expect(result.footing).toBeUndefined();
    expect(result.resolved.baseExtraMm).toBeUndefined();
  });
  it('matches grouped references without matching an unrelated column', () => {
    expect(columnReferenceMatches('C1-C12', 'C1-12')).toBe(true);
    expect(columnReferenceMatches('C1-12', 'C8')).toBe(true);
    expect(columnReferenceMatches('C1-12', 'C13')).toBe(false);
    expect(columnReferenceMatches('C1-12', 'B1')).toBe(false);
  });
});
