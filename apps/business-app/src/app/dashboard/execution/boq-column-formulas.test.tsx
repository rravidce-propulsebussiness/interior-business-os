import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BoqColumnFormulas,
  BoqColumnAutomaticDetails,
  BoqColumnSpliceMethod,
} from './boq-column-formulas';
import {
  automaticColumnBbs,
  DEFAULT_STRUCTURAL_SETTINGS,
  normalizeConcreteMix,
  newFootingType,
  parseBars,
  columnRingFormula,
  type DesignColumnType,
} from '@business-os/core/construction-boq';

const column: DesignColumnType = {
  label: 'C1',
  count: 12,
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
};
const render = (props: Partial<Parameters<typeof BoqColumnFormulas>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(BoqColumnFormulas, {
      column,
      concreteGrade: 20,
      steelGrade: 'Fe500',
      coverMm: 40,
      lapDiameters: 50,
      ...props,
    }),
  );
describe('column formula preview', () => {
  it('shows overlap by default and only requests coupler data for the explicit coupler selection', () => {
    const renderMethod = (bbs: DesignColumnType['bbs']) =>
      renderToStaticMarkup(
        createElement(BoqColumnSpliceMethod, {
          column: { ...column, ...(bbs ? { bbs } : {}) },
          onChange: () => {},
        }),
      );
    expect(renderMethod(undefined)).toContain('value="overlap" selected');
    expect(renderMethod(undefined)).not.toContain('Coupler specification');
    expect(renderMethod({ spliceMethod: 'coupler' })).toContain(
      'Coupler specification',
    );
    expect(
      render({ column: { ...column, bbs: { spliceMethod: 'coupler' } } }),
    ).not.toContain('Lap used for this column');
    expect(
      render({
        column: { ...column, bars: '6-16' },
        steelGrade: 'Fe550',
        coverMm: 20,
      }),
    ).toContain('1396 mm');
  });
  it('recalculates displayed laps when concrete or steel grade changes', () => {
    expect(render()).toContain('680 mm');
    expect(render({ concreteGrade: 25 })).toContain('583 mm');
    expect(render({ steelGrade: 'Fe415' })).toContain('565 mm');
  });
  it('shows provisional status when package steel grade is missing', () => {
    const html = render({ steelGrade: undefined });
    expect(html).toContain('Steel grade missing from package');
    expect(html).toContain('600 mm');
    expect(html).toContain('provisional company multiplier');
  });
  it('shows formula minimum and the larger drawing override actually used', () => {
    expect(
      render({
        column: { ...column, bbs: { lapMm: 900, ringCutLengthMm: 1100 } },
      }),
    ).toContain('900 mm');
    expect(render({ column: { ...column, bbs: { lapMm: 100 } } })).toContain(
      '680 mm',
    );
    expect(
      render({ column: { ...column, bbs: { ringCutLengthMm: 1100 } } }),
    ).toContain('1100');
  });
  it('uses the procurement ring formula and responds to cover and diameter', () => {
    const ring = columnRingFormula(304.8, 304.8, 40, 8);
    expect(ring.cutLengthMm).toBe(1018);
    expect(ring.hookMm).toBe(75);
    expect(render()).toContain('1018 mm');
    expect(render({ coverMm: 50 })).toContain('938 mm');
    expect(columnRingFormula(304.8, 304.8, 40, 10).hookMm).toBe(80);
    expect(columnRingFormula(100, 100, 50, 8).valid).toBe(false);
  });
});

describe('automatic BBS fields', () => {
  it('shows actual formula values by default, including six-foot site depth', () => {
    const automatic = automaticColumnBbs({
      column,
      bars: parseBars(column.bars),
      footings: [
        {
          ...newFootingType(0),
          label: 'F1',
          count: 12,
          columnRefs: 'C1',
          lengthFeet: 5,
          widthFeet: 5,
          thicknessIn: 24,
        },
      ],
      beams: [],
      settings: {
        ...DEFAULT_STRUCTURAL_SETTINGS,
        foundationDepthFeet: 6,
        coverFootingMm: 50,
        coverColumnMm: 40,
      },
      concreteMix: normalizeConcreteMix({}),
      steelGrade: 'Fe500',
      floorCount: 2,
    });
    const html = renderToStaticMarkup(
      createElement(BoqColumnAutomaticDetails, {
        automatic,
        overrides: {},
        footings: [],
        onChange: () => {},
      }),
    );
    expect(html).toContain('Depth to footing bottom (ft)');
    expect(html).toContain('value="6"');
    expect(html).toContain('value="74"');
    expect(html).toContain('value="680"');
    expect(html).toContain('Use automatic formulas');
    expect(html).not.toContain('Drawing required');
    expect(html).toContain('Automatic');
  });
  it('labels saved overrides and provides a reset without hiding invalid saved units', () => {
    const automatic = automaticColumnBbs({
      column: { ...column, bbs: { footingBottomDepthMm: 6 } },
      bars: parseBars(column.bars),
      footings: [],
      beams: [],
      settings: DEFAULT_STRUCTURAL_SETTINGS,
      concreteMix: normalizeConcreteMix({}),
      steelGrade: 'Fe500',
      floorCount: 2,
    });
    const html = renderToStaticMarkup(
      createElement(BoqColumnAutomaticDetails, {
        automatic,
        overrides: { footingBottomDepthMm: 6 },
        footings: [],
        onChange: () => {},
      }),
    );
    expect(html).toContain('value="0.02"');
    expect(html).toContain('Drawing override');
    expect(html).toContain('Reset to automatic');
  });
});
