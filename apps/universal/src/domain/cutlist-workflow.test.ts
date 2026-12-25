import { describe, expect, it, vi } from 'vitest';
import { CUTLIST_ITEMS } from '@business-os/cutlist-engine';
import {
  customFactoryPanel,
  generateUnit,
  resizeFactoryPanel,
} from './calculators';
import { factoryCsv, factoryLabels } from './cutlist-documents';
import {
  manufacturingDefaults,
  manufacturingOptions,
} from './manufacturing-settings';
import { documentHtml } from '../platform/device-policy';

const wardrobe = {
  item: 'wardrobe',
  width: '1800',
  height: '2100',
  depth: '600',
  quantity: '1',
  innerLaminate: 'Ivory',
  outerLaminate: 'Walnut',
};
const custom = {
  customName: 'Shelf',
  customCode: 'CUS-1',
  customLength: '600.5',
  customWidth: '400.25',
  customQuantity: '1',
  customThickness: '18',
  innerLaminate: 'Ivory',
  outerLaminate: 'Walnut',
};

describe('native factory workflow', () => {
  it('generates every supported unit without a browser crypto global', () => {
    vi.stubGlobal('crypto', undefined);
    try {
      for (const item of CUTLIST_ITEMS) {
        const panels = generateUnit(
          { ...wardrobe, item: item.key },
          `native-${item.key}`,
        );
        expect(panels.length).toBeGreaterThan(0);
        expect(new Set(panels.map((panel) => panel.id)).size).toBe(
          panels.length,
        );
      }
      const panels = generateUnit(wardrobe, 'native-wardrobe');
      expect(panels).toHaveLength(7);
      expect(panels[0]!.innerLaminate).toBe('Ivory');
      expect(panels[0]!.outerLaminate).toBe('Walnut');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('retains exact manual finished sizes and invalidates an old machining review on resize', () => {
    const panel = customFactoryPanel(custom, 'custom-one');
    expect([
      panel.length,
      panel.width,
      panel.edgeBanding.L1.dimension,
      panel.edgeBanding.W1.dimension,
    ]).toEqual([600.5, 400.25, 600.5, 400.25]);
    expect(panel.machining).toEqual([]);
    expect(panel.outerLaminate).toBe('Walnut');
    const updated = resizeFactoryPanel(
      { ...panel, machiningReviewed: true },
      { width: 420.125 },
    );
    expect(updated.width).toBe(420.125);
    expect(updated.edgeBanding.W2.dimension).toBe(420.125);
    expect(updated.machiningReviewed).toBe(false);
    expect(() =>
      customFactoryPanel({ ...custom, customQuantity: '1.5' }, 'bad'),
    ).toThrow('whole');
    expect(() =>
      customFactoryPanel({ ...custom, customLength: '' }, 'bad'),
    ).toThrow('length');
  });
  it('uses the canonical corner unit rules with explicit return and post dimensions', () => {
    const panels = generateUnit(
      {
        ...wardrobe,
        variant: 'corner',
        cornerLeftWidth: '1000',
        cornerRightWidth: '850',
        cornerReturnDepth: '550',
        cornerPostWidth: '75',
      },
      'corner',
    );
    expect(panels.some((panel) => panel.code.includes('COR-LV'))).toBe(true);
    expect(panels.some((panel) => panel.code.includes('COR-POST'))).toBe(true);
    expect(() =>
      generateUnit(
        {
          ...wardrobe,
          variant: 'corner',
          cornerLeftWidth: '',
          cornerRightWidth: '850',
          cornerReturnDepth: '550',
          cornerPostWidth: '75',
        },
        'bad',
      ),
    ).toThrow('Corner left width');
  });
  it('exports exact decimals and protects formula-like factory text in CSV', () => {
    const panel = customFactoryPanel(
      { ...custom, customName: '=HYPERLINK("https://example.invalid")' },
      'csv',
    );
    const csv = factoryCsv([panel]);
    expect(csv).toContain('"600.5","400.25","1"');
    expect(csv).toContain('"\'=HYPERLINK(""https://example.invalid"")"');
    expect(csv).toContain('"Ivory"');
    expect(csv).toContain('"Walnut"');
  });
  it('prints one exact-size label per piece in bounded batches with escaped content', () => {
    const panel = customFactoryPanel(
      {
        ...custom,
        customQuantity: '125',
        customName: '<script>alert(1)</script>',
      },
      'labels',
    );
    const first = factoryLabels([panel], 0, 62, 60);
    const second = factoryLabels([panel], 1, 62, 60);
    expect([first.first, first.last, first.total]).toEqual([1, 100, 125]);
    expect([second.first, second.last]).toEqual([101, 125]);
    const html = documentHtml(second.document);
    expect(html.match(/class="label"/g)).toHaveLength(25);
    expect(html).toContain('@page{size:62mm 60mm;margin:0}');
    expect(html).toContain('600.5 × 400.25 × 18');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(() => factoryLabels([panel], 0, 0, 60)).toThrow('Label width');
    expect(() =>
      documentHtml({
        ...second.document,
        labels: { widthMm: Infinity, heightMm: 60 },
      }),
    ).toThrow('Label width');
  });
});

describe('saved manufacturing rules reuse the canonical generator', () => {
  it('validates raw input without accepting incomplete or nonfinite numbers', () => {
    expect(
      manufacturingOptions(manufacturingDefaults).minifixCamDiameter,
    ).toBeGreaterThan(0);
    expect(() =>
      manufacturingOptions({ ...manufacturingDefaults, grooveDepth: '' }),
    ).toThrow('Groove depth');
    expect(() =>
      manufacturingOptions({ ...manufacturingDefaults, grooveDepth: '1.' }),
    ).toThrow('Groove depth');
    expect(() =>
      manufacturingOptions({ ...manufacturingDefaults, grooveDepth: Infinity }),
    ).toThrow('Groove depth');
    expect(() =>
      manufacturingOptions({
        ...manufacturingDefaults,
        fullFixedShelfCount: '1.5',
      }),
    ).toThrow('whole');
  });
  it('retains signed clearance factors, exact panel rules, explicit empty holes and separate faces', () => {
    const options = manufacturingOptions({
      ...manufacturingDefaults,
      panelFitMode: 'outer-to-outer',
      rules: [
        {
          item: 'wardrobe',
          code: 'WR-SH-*',
          grain: 'width',
          clearances: [
            {
              name: 'Shelf fitting',
              L: '-1',
              W: '0',
              Lply: '2',
              Wply: '0',
              Ledge: '1',
              Wedge: '0',
            },
          ],
          overrideHoles: true,
          holes: [],
          overrideGroove: true,
          grooveEnabled: false,
          L1Material: 'Ivory',
          L1Thickness: '1.5',
        },
      ],
    });
    expect(options.panelFitMode).toBe('outer-to-outer');
    expect(options.panelClearanceRules['wardrobe:WR-SH-*']![0]).toMatchObject({
      L: -1,
      Lply: 2,
      Ledge: 1,
    });
    expect(options.panelHoleRules['wardrobe:WR-SH-*']).toEqual([]);
    expect(options.panelGrooveRules['wardrobe:WR-SH-*']!.enabled).toBe(false);
    expect(options.panelEdgeBandingRules['wardrobe:WR-SH-*']!.L1).toEqual({
      material: 'Ivory',
      thickness: 1.5,
    });
    expect(generateUnit(wardrobe, 'rules', options)[0]!.outerLaminate).toBe(
      'Walnut',
    );
  });
  it('rejects duplicate panel definitions and oversized hole quantities', () => {
    const rule = { item: 'wardrobe', code: 'WR-TP', holes: [], clearances: [] };
    expect(() => manufacturingOptions({ rules: [rule, rule] })).toThrow(
      'duplicate',
    );
    expect(() =>
      manufacturingOptions({
        rules: [
          {
            ...rule,
            holes: [
              {
                fitting: 'screw',
                quantity: '1000',
                edge: 'top',
                surface: 'A',
                startOffset: '10',
                spacing: '32',
                offsetFromEdge: '18',
                diameter: '5',
                depth: '12',
              },
            ],
          },
        ],
      }),
    ).toThrow('Hole quantity');
  });
});
