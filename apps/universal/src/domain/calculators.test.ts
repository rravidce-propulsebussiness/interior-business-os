import { describe, expect, it } from 'vitest';
import {
  boardPlan,
  constructionQuote,
  generateUnit,
  interiorQuote,
} from './calculators';

describe('universal calculation adapters retain canonical engines', () => {
  it('preserves decimal rates and quantities through the exact manual quote engine', () => {
    const result = interiorQuote({
      lines: [{ name: 'Panel', quantity: '2.5', rate: '10.25', unit: 'sqft' }],
      discount: '10',
    });
    expect(result.totals.subtotal).toBe('25.625');
    expect(result.totals.final_amount).toBe('23.0625');
  });
  it('uses the existing floor quotation engine for dimensions and total', () => {
    const result = constructionQuote({
      rows: [
        {
          name: 'Ground floor',
          lengthFeet: '40',
          widthFeet: '30',
          ratePerSqft: '1800',
        },
      ],
    });
    expect(result.totalAreaSqft).toBe('1200.00');
    expect(result.total).toBe('2160000.00');
  });
  it('keeps distinct panel identities for identical units', () => {
    const input = {
      item: 'wardrobe',
      width: '1800',
      height: '2100',
      depth: '600',
      quantity: '1',
    };
    const first = generateUnit(input, 'unit-one');
    const second = generateUnit(input, 'unit-two');
    expect(first.length).toBeGreaterThan(0);
    expect(new Set([...first, ...second].map((panel) => panel.id)).size).toBe(
      first.length + second.length,
    );
  });
  it('retains manual decimal panel edits in board placements', () => {
    const source = generateUnit(
      {
        item: 'wardrobe',
        width: '1800',
        height: '2100',
        depth: '600',
        quantity: '1',
      },
      'unit',
    );
    const panel = { ...source[0]!, length: 400.5, width: 300.25, quantity: 1 };
    const result = boardPlan([panel], '2440x1220', '10', '3');
    expect(result.layouts[0]!.placements[0]!.panelLength).toBe(400.5);
    expect(result.layouts[0]!.placements[0]!.panelWidth).toBe(300.25);
  });
  it('rejects invalid units, fractional copies and oversized optimization inputs', () => {
    expect(() =>
      generateUnit(
        {
          item: 'wardrobe',
          width: '1800',
          height: '2100',
          depth: '600',
          quantity: '1.5',
        },
        'unit',
      ),
    ).toThrow('whole');
    expect(() =>
      generateUnit(
        {
          item: 'wardrobe',
          width: '-1',
          height: '2100',
          depth: '600',
          quantity: '1',
        },
        'unit',
      ),
    ).toThrow('Width');
    expect(() => boardPlan([], 'invalid', '10', '3')).toThrow('board');
  });
});
