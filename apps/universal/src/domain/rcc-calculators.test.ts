import { describe, expect, it } from 'vitest';
import {
  calculateColumn,
  calculateFooting,
  calculateRcc,
  calculateSteel,
  rccDefaults,
  rccDocument,
  readRccResult,
  type RccResult,
} from './rcc-calculators';
import type { WorkspaceData } from '../data/workspace-types';

const quantity = (result: RccResult, key: string) =>
  result.metrics.find((metric) => metric.key === key)!.value;
const footing: WorkspaceData = {
  label: 'F1',
  type: 'isolated',
  geometry: 'flat',
  count: '2',
  lengthFeet: '5',
  widthFeet: '5',
  thicknessIn: '12',
  mesh: 'single',
  coverMm: '0',
  bottomBarDia: '12',
  bottomSpacingIn: '6',
  bottomBendIn: '0',
  pedestal: false,
};
const column: WorkspaceData = {
  label: 'C1',
  widthMm: '300',
  depthMm: '450',
  coverMm: '40',
  ringDia: '8',
  bars: '4-16+2-12',
  mainCoverMm: '50',
  concreteGrade: '25',
  steelGrade: 'Fe500',
  lapConditionFactor: '1',
};

describe('drawing-based RCC adapters', () => {
  it('does not calculate blank templates or silently substitute structural measurements', () => {
    expect(() => calculateRcc(rccDefaults)).toThrow('Foundation groups');
    expect(() => calculateFooting({ ...footing, bottomBendIn: '' })).toThrow(
      'extra cut length',
    );
    expect(() => calculateColumn({ ...column, steelGrade: '' })).toThrow(
      'steel grade',
    );
    expect(() => calculateColumn({ ...column, concreteGrade: '' })).toThrow(
      'Concrete grade',
    );
  });
  it('uses measured footing volume and explicit straight cuts without the legacy full-depth bend', () => {
    const result = calculateFooting(footing);
    expect(quantity(result, 'footingCft')).toBe(50);
    expect(quantity(result, 'pads')).toBe(2);
    expect(quantity(result, 'totalM3')).toBeCloseTo(1.4158423296, 9);
    const mesh = result.sections.find(
      (section) => section.heading === 'Mesh cutting quantities',
    )!;
    expect(mesh.rows).toHaveLength(2);
    expect(mesh.rows[0]?.slice(0, 5)).toEqual(['bottom', 12, 22, 5, 1524]);
    expect(mesh.rows[1]?.slice(0, 5)).toEqual(['bottom', 12, 22, 5, 1524]);
  });
  it('retains the original sloped and strap calculations while keeping pedestal concrete separate', () => {
    const sloped = calculateFooting({
      ...footing,
      count: '1',
      geometry: 'sloped',
      lengthFeet: '6',
      widthFeet: '6',
      thicknessIn: '24',
      topLengthFeet: '2',
      topWidthFeet: '2',
      edgeThicknessIn: '12',
      mesh: 'none',
    });
    expect(quantity(sloped, 'footingCft')).toBeCloseTo(53.3333333333, 8);
    const strap = calculateFooting({
      ...footing,
      type: 'strap',
      mesh: 'none',
      padsPerGroup: '2',
      strapLengthFeet: '10',
      strapWidthIn: '12',
      strapDepthIn: '12',
      pedestal: true,
      pedestalsPerGroup: '1',
      pedestalWidthIn: '12',
      pedestalDepthIn: '12',
      pedestalHeightFeet: '3',
    });
    expect(quantity(strap, 'footingCft')).toBe(120);
    expect(quantity(strap, 'pedestalCft')).toBe(6);
    expect(quantity(strap, 'meshKg')).toBe(0);
    expect(
      strap.warnings.some((warning) =>
        warning.includes('Strap beam reinforcement'),
      ),
    ).toBe(true);
  });
  it('parses drawing feet/inches and rejects inverted top geometry or cover that removes the usable section', () => {
    expect(
      quantity(
        calculateFooting({ ...footing, lengthFeet: '5\'6"', mesh: 'none' }),
        'footingCft',
      ),
    ).toBe(55);
    expect(() =>
      calculateFooting({
        ...footing,
        geometry: 'sloped',
        topLengthFeet: '8',
        topWidthFeet: '2',
        edgeThicknessIn: '6',
      }),
    ).toThrow('Top length');
    expect(() =>
      calculateFooting({ ...footing, thicknessIn: '2', coverMm: '40' }),
    ).toThrow('no usable');
  });
  it('preserves mixed-bar development/lap, ring and cross-tie results and drawing overrides', () => {
    const result = calculateColumn(column);
    expect(quantity(result, 'mainBars')).toBe(6);
    expect(quantity(result, 'ringCutMm')).toBe(1298);
    expect(quantity(result, 'crossTieCount')).toBe(1);
    expect(quantity(result, 'crossTieCutMm')).toBe(338);
    expect(
      result.sections.find(
        (section) =>
          section.heading === 'Tension development and lap reference',
      )?.rows,
    ).toEqual([
      [16, 4, 777, 777, 1],
      [12, 2, 583, 583, 1],
    ]);
    const drawing = calculateColumn({
      ...column,
      ringCutOverrideMm: '1250',
      crossTieCountOverride: '2',
      crossTieCutOverrideMm: '400',
    });
    expect(quantity(drawing, 'ringCutMm')).toBe(1250);
    expect(quantity(drawing, 'crossTieCount')).toBe(2);
    expect(quantity(drawing, 'crossTieCutMm')).toBe(400);
  });
  it('rejects partially recognized bar notation and preserves the low-cover condition factor', () => {
    expect(() => calculateColumn({ ...column, bars: '4-16+broken' })).toThrow(
      'complete',
    );
    expect(() => calculateColumn({ ...column, bars: '4-16hidden' })).toThrow(
      'complete',
    );
    const rows = calculateColumn({
      ...column,
      mainCoverMm: '20',
    }).sections.find(
      (section) => section.heading === 'Tension development and lap reference',
    )!.rows;
    expect(rows[0]?.[4]).toBe(1.4);
    expect(rows[1]?.[4]).toBe(1.4);
    const asymmetric = calculateColumn({ ...column, bars: '5-16' });
    expect(
      asymmetric.warnings.some((warning) =>
        warning.includes('cannot be inferred'),
      ),
    ).toBe(true);
  });
  it('reuses same-diameter physical remnants and never adds splices to single cuts', () => {
    const result = calculateSteel({
      label: 'S1',
      stockLengthMm: '12000',
      cutLossMm: '0',
      rows: [
        {
          label: 'A',
          kind: 'piece',
          diameterMm: '16',
          lengthMm: '8000',
          count: '1',
        },
        {
          label: 'B',
          kind: 'piece',
          diameterMm: '16',
          lengthMm: '3500',
          count: '1',
        },
      ],
    });
    expect(quantity(result, 'rods')).toBe(1);
    expect(quantity(result, 'purchasedKg')).toBe(18.96);
    expect(
      result.sections
        .find((section) => section.heading === 'Procurement allocation')
        ?.rows.map((row) => row[2]),
    ).toEqual([1, 0]);
    expect(() =>
      calculateSteel({
        label: 'S2',
        stockLengthMm: '12000',
        cutLossMm: '0',
        rows: [
          {
            label: 'Long',
            kind: 'piece',
            diameterMm: '16',
            lengthMm: '19000',
            count: '2',
          },
        ],
      }),
    ).toThrow('single drawing cut exceeds');
  });
  it('retains every entered overlap in long runs and respects cutting loss capacity', () => {
    const result = calculateSteel({
      label: 'S3',
      stockLengthMm: '12000',
      cutLossMm: '0',
      rows: [
        {
          label: 'Run',
          kind: 'run',
          diameterMm: '16',
          lengthMm: '19000',
          count: '2',
          lapMm: '1000',
        },
      ],
    });
    expect(quantity(result, 'rods')).toBe(4);
    expect(quantity(result, 'installedKg')).toBe(63.21);
    expect(
      result.sections.find(
        (section) => section.heading === 'Physical cutting schedule',
      )?.rows,
    ).toEqual([
      ['Run', 16, 12000, 2],
      ['Run', 16, 8000, 2],
    ]);
    const withLoss = calculateSteel({
      label: 'S4',
      stockLengthMm: '12000',
      cutLossMm: '10',
      rows: [
        {
          label: 'Run',
          kind: 'run',
          diameterMm: '16',
          lengthMm: '19000',
          count: '2',
          lapMm: '1000',
        },
      ],
    });
    expect(
      withLoss.sections.find(
        (section) => section.heading === 'Physical cutting schedule',
      )?.rows,
    ).toEqual([
      ['Run', 16, 11990, 2],
      ['Run', 16, 8010, 2],
    ]);
  });
  it('requires explicit overlap and whole quantities and produces a structured traceable draft document', () => {
    const raw = {
      label: 'S5',
      stockLengthMm: '12000',
      cutLossMm: '0',
      rows: [
        {
          label: 'Run',
          kind: 'run',
          diameterMm: '16',
          lengthMm: '19000',
          count: '2',
          lapMm: '',
        },
      ],
    };
    expect(() => calculateSteel(raw)).toThrow('approved overlap');
    expect(() => calculateFooting({ ...footing, count: '1.5' })).toThrow(
      'whole number',
    );
    const result = calculateColumn(column);
    const document = rccDocument(result, 'Site measurement');
    expect(document.title).toBe('Site measurement');
    expect(
      document.sections.some(
        (section) => section.heading === 'Drawing parameters',
      ),
    ).toBe(true);
    expect(document.footer).toContain('Local calculation draft');
    expect(readRccResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
    expect(readRccResult(result, 'column')).toEqual(result);
    expect(readRccResult(result, 'footing')).toBeNull();
    expect(readRccResult({ ...result, mode: ['column'] })).toBeNull();
    expect(
      readRccResult({
        ...result,
        sections: [{ heading: 'Malformed', columns: ['Piece'], rows: [[]] }],
      }),
    ).toBeNull();
    expect(
      readRccResult({ ...result, metrics: [{ value: Infinity }] }),
    ).toBeNull();
  });
});
