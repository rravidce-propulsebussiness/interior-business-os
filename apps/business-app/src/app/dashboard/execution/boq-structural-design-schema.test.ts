import { describe, expect, it } from 'vitest';
import { normalizeDesign } from '@business-os/core/construction-boq';
import { structuralDesignSchema } from './boq-structural-design-schema';

describe('saved BOQ structural drawing persistence', () => {
  it('round-trips all new structural schedules without losing mixed steel or floor associations', () => {
    const input = {
      columns: [
        {
          label: 'C1',
          count: 4,
          floors: 2,
          bars: '4-16+2-12',
          widthIn: 9,
          depthIn: 12,
          bbs: {
            footingRef: 'F1',
            meshOffsetMm: 51,
            baseExtraMm: 0,
            roofExtraMm: 0,
            lapMm: 914,
          },
        },
      ],
      beams: [
        {
          label: 'B1',
          bars: '2-16+2-12',
          runFeet: [60, 80],
          countsByFloor: [3, 4],
          widthIn: 9,
          depthIn: 15,
          stirrupDia: 8,
          stirrupSpacingIn: 6,
        },
      ],
      footings: [
        {
          label: 'F1',
          count: 4,
          reinforcement: [
            { layer: 'bottom', direction: 'length', dia: 16, spacingIn: 6 },
            { layer: 'top', direction: 'width', dia: 12, spacingIn: 8 },
          ],
        },
      ],
      plinthRunFeet: 0,
      plinthBeams: [
        {
          label: 'PB1',
          count: 2,
          lengthFeet: 15,
          widthIn: 9,
          depthIn: 12,
          bars: '4-16+2-12',
          stirrupDia: 8,
          stirrupSpacingIn: 6,
        },
      ],
      slabPanels: [
        {
          label: 'S1',
          floor: 'Ground Floor',
          count: 2,
          lengthFeet: 10,
          widthFeet: 12,
          thicknessIn: 6,
          reinforcement: [
            { layer: 'bottom', direction: 'length', dia: 16, spacingIn: 6 },
            { layer: 'top', direction: 'width', dia: 12, spacingIn: 8 },
          ],
        },
      ],
      staircases: [
        {
          label: 'ST1',
          floor: 'First Floor',
          count: 1,
          widthFeet: 3.5,
          riserIn: 6,
          treadIn: 10,
          waistIn: 6,
          landingFeet: 4,
          reinforcement: [
            { role: 'main', dia: 12, spacingIn: 6 },
            { role: 'distribution', dia: 8, spacingIn: 8 },
          ],
        },
      ],
      settings: { slabThicknessIn: 5 },
    };
    const saved = structuralDesignSchema.parse(input);
    const reopened = structuralDesignSchema.parse(
      JSON.parse(JSON.stringify(saved)),
    );
    expect(reopened).toEqual(input);
    const normalized = normalizeDesign(reopened)!;
    expect(normalized.columns[0]?.bbs).toEqual(input.columns[0]?.bbs);
    expect(normalized.beams[0]?.countsByFloor).toEqual([3, 4]);
    expect(normalized.plinthBeams?.[0]?.bars).toBe('4-16+2-12');
    expect(normalized.slabPanels?.[0]?.reinforcement).toHaveLength(2);
    expect(normalized.staircases?.[0]?.reinforcement).toHaveLength(2);
    expect(normalized.footings[0]?.reinforcement).toHaveLength(2);
  });

  it('accepts old structural BOQs and drops obsolete column purchase overrides', () => {
    const previous = {
      footings: [],
      columns: [],
      beams: [],
      plinthRunFeet: 60,
      settings: { plinthBeamWidthIn: 9 },
    };
    const withOldOverrides = {
      ...previous,
      columnStockLengthMm: 6000,
      columnCutLossMm: 3,
    };
    expect(structuralDesignSchema.parse(withOldOverrides)).toEqual(previous);
    expect(normalizeDesign(withOldOverrides)).toEqual(
      normalizeDesign(previous),
    );
    expect(
      normalizeDesign(structuralDesignSchema.parse(previous))?.plinthRunFeet,
    ).toBe(60);
  });

  it('rejects excessively large schedules before saving', () => {
    expect(
      structuralDesignSchema.safeParse({
        footings: [],
        columns: [],
        beams: [],
        plinthRunFeet: 0,
        slabPanels: Array.from({ length: 101 }, (_, i) => ({ label: 'S' + i })),
      }).success,
    ).toBe(false);
  });
});

it('persists separate stage column entries beyond the old global twenty-row limit', () => {
  const columns = ['Foundation', 'Ground Floor', 'First Floor'].flatMap(
    (stage) =>
      Array.from({ length: 10 }, (_, i) => ({
        stage,
        label: `C${i + 1}`,
        count: 1,
        bars: '4-12',
        terminates: stage === 'First Floor',
      })),
  );
  const saved = structuralDesignSchema.parse({
    columns,
    footings: [],
    beams: [],
    plinthRunFeet: 0,
  });
  const normalized = normalizeDesign(JSON.parse(JSON.stringify(saved)))!;
  expect(normalized.columns).toHaveLength(30);
  expect(
    normalized.columns.filter((c) => c.stage === 'Ground Floor'),
  ).toHaveLength(10);
  expect(normalized.columns.at(-1)?.terminates).toBe(true);
  expect(
    structuralDesignSchema.safeParse({
      columns: Array.from({ length: 21 }, () => columns[0]!),
      beams: [],
      plinthRunFeet: 0,
    }).success,
  ).toBe(false);
});
