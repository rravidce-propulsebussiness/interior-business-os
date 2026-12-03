import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BoqColumnFormulas } from './boq-column-formulas';
import {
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
