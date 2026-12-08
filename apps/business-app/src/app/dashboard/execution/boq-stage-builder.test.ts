import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BoqStageBuilder,
  InputNumber,
  isDerivedQuantityReadOnly,
  withSlabSchedule,
  categoryFor,
  incompleteColumnEstimate,
  columnEntryHeightFeet,
} from './boq-stage-builder';
import { editorUnit } from './boq-compact-editor';
import { BoqFootingEditor } from './boq-footing-editor';
import { BarsPicker } from './boq-design-schedule';
import {
  measuredCounts,
  normalizeConcreteMix,
  normalizeStructuralSettings,
  newFootingType,
} from '@business-os/core/construction-boq';
import type {
  BoqCounts,
  BoqFloor,
  StructuralSettings,
} from '@business-os/core/construction-boq';

type StageProps = ComponentProps<typeof BoqStageBuilder>;
const noop = () => {};

const base: StageProps = {
  floors: [{ name: 'Ground Floor' } as BoqFloor],
  lines: [],
  projectId: '',
  projects: [],
  onProjectChange: noop,
  title: 'Test BOQ',
  onTitleChange: noop,
  quoteLabel: 'Final quotation',
  design: null,
  onDesignChange: noop,
  counts: { floors: {} } as BoqCounts,
  onCountsChange: noop,
  structuralSettings: {} as StructuralSettings,
  structuralRmcEnabled: true,
  structuralRmcRate: 5000,
  concreteMix: normalizeConcreteMix(null),
  onConcreteMixChange: noop,
  steelSpec: { brand: 'JSW', grade: 'Fe500D' },
  rmcRateForGrade: () => 5000,
  onStructuralRmcToggle: noop,
  onStructuralRmcRateChange: noop,
  onAddGeometry: noop,
  onUpdateGeometry: noop,
  onFloorChange: noop,
  repeatFrom: {},
  onRepeatFloors: noop,
  onCustomizeFloor: noop,
  onUpdateQuantity: noop,
  onResetQuantity: noop,
  onUpdateRate: noop,
  rateFor: (output) => output.rate ?? 0,
  onAddManual: noop,
  onUpdateMiscellaneous: noop,
  onRemoveManual: noop,
  onSave: noop,
  onDetailedBoq: noop,
  canOpenDetailed: true,
  canViewCost: true,
  canSave: true,
  busy: false,
  newDocument: true,
  initialStep: 4,
};

describe('compact BOQ entry stages', () => {
  it.each([true, false])(
    'spans only actual excavation columns with cost access %s',
    (canViewCost) => {
      const html = renderToStaticMarkup(
        createElement(BoqStageBuilder, {
          ...base,
          canViewCost,
          initialEditor: { stage: 'Foundation', category: 'excavation' },
        }),
      );
      const table = html.match(
        /aria-label="Excavation measured items"[\s\S]*?<\/table>/,
      )?.[0];
      expect(table).toBeDefined();
      const headings = table?.match(/<th>/g)?.length;
      expect(table).toContain(`colSpan="${headings}"`);
    },
  );

  it('keeps footing site-mix materials out of the PCC bucket in legacy Foundation lines', () => {
    const line: StageProps['lines'][number] = {
      id: 'legacy-foundation',
      name: 'Foundation: 14 footings',
      section: 'Foundation',
      kind: 'quote-foundation',
      inputs: {},
      outputs: [
        { name: 'Earthwork excavation', quantity: 93.45, unit: 'm³' },
        { name: 'PCC 1:4:8 bed (reference only)', quantity: 2.86, unit: 'm³' },
        { name: 'Cement', quantity: 9.7, unit: 'bag' },
        { name: 'Sand', quantity: 2.15, unit: 't' },
        { name: '40 mm aggregate', quantity: 4.03, unit: 't' },
        {
          name: 'Footing concrete (M20) · volume only',
          quantity: 9.4,
          unit: 'm³',
        },
        { name: 'Cement', quantity: 75.8, unit: 'bag' },
        { name: 'Sand', quantity: 6.32, unit: 't' },
        { name: '20 mm aggregate', quantity: 11.85, unit: 't' },
        { name: '12 mm TMT', quantity: 44, unit: 'rod' },
      ],
    };
    expect(line.outputs.map((o) => categoryFor(line, o))).toEqual([
      'excavation',
      'pcc',
      'pcc',
      'pcc',
      'pcc',
      'footings',
      'footings',
      'footings',
      'footings',
      'footings',
    ]);
  });
  it('labels a column subtotal as incomplete when the main-bar connection is unresolved', () => {
    const line: StageProps['lines'][number] = {
      id: 'pending-columns',
      name: 'Foundation: 14 columns',
      section: 'Foundation',
      kind: 'quote-columns',
      inputs: {},
      outputs: [
        {
          name: '8 mm TMT',
          material: 'steel',
          quantity: 48,
          unit: 'rod',
          rate: 322,
        },
      ],
      issues: [
        {
          code: 'outgoing_lap',
          severity: 'error',
          stage: 'Foundation',
          column: 'C1',
          field: 'splice',
          message: 'Overlap does not fit.',
        },
      ],
    };
    expect(incompleteColumnEstimate([line], 'Foundation')).toBe(true);
    expect(incompleteColumnEstimate([line], 'Ground Floor')).toBe(false);
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, { ...base, lines: [line] }),
    );
    expect(html).toContain('Incomplete — main steel pending');
    expect(html).toContain('Partial subtotal');
    const preview = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        lines: [line],
        initialStagePreview: true,
      }),
    );
    expect(preview).toContain('Calculated subtotal — incomplete');
    expect(preview).not.toContain('Total Stage Cost');
  });
  it('shows only floor setup measurements without redundant save or cost labels', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialStep: 2,
        autoSaveLabel: 'Saved automatically',
        floors: [
          {
            name: 'Ground Floor',
            areaSqft: 1000,
            lengthFeet: 25,
            widthFeet: 40,
            heightFeet: 11,
          },
        ],
      }),
    );
    expect(html).toContain('Ground Floor');
    expect(html).toContain('Height (ft)');
    expect(html).not.toContain('Saved automatically');
    expect(html).not.toContain('Construction ERP');
    expect(html).not.toContain('Floor and Project Setup');
    expect(html).not.toContain('Total Stage Cost');
  });

  it('fills the Foundation estimate page and opens preview separately', () => {
    const html = renderToStaticMarkup(createElement(BoqStageBuilder, base));
    expect(html).toContain('Step 3 of 11');
    expect(html).toContain('View or edit Excavation on Foundation');
    expect(html).toContain('View or edit Footings on Foundation');
    expect(html).toContain('View or edit Columns on Foundation');
    expect(html).toContain('View or edit Plinth Beam on Foundation');
    expect(html).toContain('>Preview</button>');
    expect(html).not.toContain('aria-label="Stage Preview"');
    expect(html).not.toContain('Total Stage Cost');
    const preview = renderToStaticMarkup(
      createElement(BoqStageBuilder, { ...base, initialStagePreview: true }),
    );
    expect(preview).toContain('aria-label="Stage Preview"');
    expect(preview).toContain('Back to estimate');
    expect(preview).toContain('Total Stage Cost');
    expect(preview).toContain('Review Details');
    expect(preview).not.toContain('View or edit Columns on Foundation');
    expect(html).toContain('Save &amp; Next');
    expect(html).not.toContain('Required construction work');
    expect(html).not.toContain('Test BOQ');
    expect((html.match(/boq-stage-misc-trigger/g) ?? []).length).toBe(1);
  });

  it('previews only entered amounts with separate material and labour totals', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialStagePreview: true,
        lines: [
          {
            id: 'foundation-test',
            name: 'Measured excavation',
            section: 'Foundation',
            kind: 'measured-geometry',
            inputs: {
              stageCategory: 'excavation',
              count: 1,
              lengthFeet: 10,
              widthFeet: 8,
              depthFeet: 2,
            },
            outputs: [
              {
                name: 'Excavation labour',
                material: 'labour_excavation',
                quantity: 2,
                unit: 'm³',
                rate: 300,
              },
              {
                name: 'Measured material',
                material: 'sand',
                quantity: 3,
                unit: 'm³',
                rate: 100,
              },
            ],
          },
        ],
      }),
    );
    expect(html).toContain('₹600');
    expect(html).toContain('₹300');
    expect(html).toContain('₹900');
    expect(html).toContain('items need review');
    expect(html).not.toContain('Item Description');
  });

  it('keeps the one Foundation stage instead of duplicating columns per floor', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialStep: 4,
        floors: [
          { name: 'Ground Floor' } as BoqFloor,
          { name: 'First Floor' } as BoqFloor,
        ],
      }),
    );
    expect(html).not.toContain('aria-label="Jump to BOQ stage"');
    expect(html).toContain('Foundation');
    expect(html).toContain('View or edit Plinth Beam on Foundation');
  });

  it('shows Columns in the floor-wise RCC stage, not only Foundation', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, { ...base, initialStep: 7 }),
    );
    expect(html).toContain('4. RCC Structure');
    expect(html).toContain('View or edit Columns on Ground Floor');
    expect(html).toContain('View or edit Beams on Ground Floor');
    expect(html).toContain('View or edit Slab on Ground Floor');
  });

  it('shows Compound Wall on Ground Floor brickwork only', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, { ...base, initialStep: 8 }),
    );
    expect(html).toContain('Brickwork');
    expect(html).toContain('Compound Wall');
    expect(html).toContain('View or edit Compound Wall on Ground Floor');
  });

  it('keeps generated window sunshade costs under Windows without quantity removal', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialStep: 9,
        lines: [
          {
            id: 'shade-from-window',
            name: 'Ground Floor: window sunshades (from measured windows)',
            kind: 'quote-window-sajjas',
            section: 'Ground Floor',
            unit: 'each',
            origin: 'quotation-structure',
            inputs: { windowCount: 2 },
            outputs: [
              {
                name: 'Cement (window sunshades)',
                material: 'cement',
                quantity: 3,
                unit: 'bag',
                rate: 390,
              },
            ],
          },
        ],
      }),
    );
    expect(html).toContain('View or edit Doors &amp; Windows on Ground Floor');
    expect(html).not.toContain('View or edit Sajjas / Sunshades');
    expect(
      isDerivedQuantityReadOnly(
        'quote-window-sajjas',
        'Cement (window sunshades)',
      ),
    ).toBe(true);
    expect(isDerivedQuantityReadOnly('quote-window-sajjas', '8 mm TMT')).toBe(
      true,
    );
    expect(isDerivedQuantityReadOnly('quote-masonry', 'Cement (plaster)')).toBe(
      true,
    );
    expect(isDerivedQuantityReadOnly('quote-doors-windows', 'Windows')).toBe(
      false,
    );
  });

  it('keeps one compact cement shelving entry without a second manual sunshade screen', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, { ...base, initialStep: 10 }),
    );
    expect(html).toContain('RCC Shelves');
    expect(html).toContain('View or edit RCC Shelves on Ground Floor');
    expect(html).not.toContain('View or edit Sajjas / Sunshades');
  });

  it('provides Penthouse / Headroom on the top-floor services screen', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialStep: 11,
        floors: [
          {
            name: 'Terrace',
            areaSqft: 400,
            lengthFeet: 20,
            widthFeet: 20,
            heightFeet: 10,
            penthouseSqft: 90,
          },
        ],
      }),
    );
    expect(html).toContain('Penthouse / Headroom');
    expect(html).toContain('90 sq ft');
    expect(html).toContain('View or edit Penthouse / Headroom');
    expect(html).toContain('Parapet Wall');
    expect(html).toContain('Waterproofing');
  });

  it('displays older manual items in Miscellaneous without dropping their costs', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        lines: [
          {
            id: 'saved-misc',
            name: 'Extra gravel delivery',
            section: 'Foundation',
            kind: 'manual',
            inputs: { quantity: 2, stageCategory: 'footings' },
            outputs: [
              {
                name: 'Extra gravel delivery',
                quantity: 2,
                unit: 'lot',
                rate: 300,
              },
            ],
          },
        ],
      }),
    );
    expect(html).toContain('Miscellaneous');
    expect(html).toContain('1 item');
    expect(html).toContain('₹600');
  });
});

describe('beam reinforcement entry', () => {
  it('renders multiple diameter/count selections and Add rod size for one beam', () => {
    const html = renderToStaticMarkup(
      createElement(BarsPicker, {
        label: 'Plinth PB1',
        value: '4-16+2-12+2-10+2-20',
        onChange: noop,
      }),
    );
    for (const index of [1, 2, 3, 4]) {
      expect(html).toContain(`Plinth PB1 set ${index} bar diameter`);
    }
    expect(html).toContain('Add rod size to Plinth PB1');
    expect(html).toContain('+ Add rod size');
    expect(html).toContain('Remove Plinth PB1 set 3');
    expect((html.match(/bar diameter/g) ?? []).length).toBe(4);
  });
});

describe('independent Footings editor', () => {
  it('offers six foundation types, one/two steel meshes and optional pedestal without column fields', () => {
    const html = renderToStaticMarkup(
      createElement(BoqFootingEditor, {
        footings: [
          {
            ...newFootingType(0),
            count: 4,
            columnRefs: 'C1, C2',
            lengthFeet: 5,
            widthFeet: 5,
          },
        ],
        columnLabels: ['C1', 'C2'],
        onChange: noop,
      }),
    );
    expect(html).toContain('Foundation configuration');
    expect(html).toContain('Isolated — single-column');
    expect(html).toContain('Combined — two or more columns');
    expect(html).toContain('Strap — two pads');
    expect(html).toContain('Raft / mat');
    expect(html).toContain('Strip / continuous');
    expect(html).toContain('Pile cap');
    expect(html).toContain('Single mesh — bottom layer');
    expect(html).toContain('Double mesh — bottom + top');
    expect(html).toContain('Include RCC pedestal');
    expect(html).toContain('Supported column IDs');
    expect(html).not.toContain('Column width');
    expect(html).not.toContain('Main bars (e.g.');
  });
});

describe('BOQ measurement boxes read drawing sizes', () => {
  const render = (unit: string) =>
    renderToStaticMarkup(
      createElement(InputNumber, {
        label: 'Depth / thickness',
        value: 5.33,
        unit,
        onChange: () => {},
      }),
    );
  it('uses a feet-aware text box for feet, never a number box', () => {
    // A type="number" box turned 5'4" into 54 ft (899 m³ of excavation).
    const html = render('ft');
    expect(html).not.toContain('type="number"');
    expect(html).toContain('inputMode="text"');
    expect(html).toContain('aria-label="Depth / thickness (ft)"');
  });
  it('keeps decimal entry for inches, millimetres and metres', () => {
    for (const unit of ['in', 'mm', 'm'])
      expect(render(unit)).toContain('inputMode="decimal"');
  });
  it('footing sizes are typed as on the drawing too', () => {
    const html = renderToStaticMarkup(
      createElement(BoqFootingEditor, {
        footings: [{ ...newFootingType(0), lengthFeet: 5, widthFeet: 5 }],
        columnLabels: ['C1'],
        onChange: () => {},
      }),
    );
    expect(html).not.toContain('type="number"');
    expect(html).toContain('(ft)');
  });
});

describe('slab schedule entry', () => {
  it('stores the whole slab bar schedule when one slab field changes', () => {
    expect(withSlabSchedule({}, 'slabDistSpacingIn', 6)).toEqual({
      slabThicknessIn: 5,
      slabMainDia: 10,
      slabMainSpacingIn: 6,
      slabDistDia: 8,
      slabDistSpacingIn: 6,
    });
  });

  it('confirms drawing values equal to the defaults and keeps entered ones', () => {
    expect(withSlabSchedule({ slabMainDia: 12 })).toMatchObject({
      slabMainDia: 12,
      slabThicknessIn: 5,
      slabDistSpacingIn: 8,
    });
  });

  it('leaves the slab alone when another setting changes', () => {
    expect(withSlabSchedule({}, 'coverMm', 40)).toEqual({ coverMm: 40 });
  });
});

describe('expanded volume worksheet', () => {
  const line = {
    id: 'excavation-one',
    name: 'F1-F12',
    section: 'Foundation',
    kind: 'measured-geometry',
    inputs: {
      stageCategory: 'excavation',
      count: 12,
      lengthFeet: 5,
      widthFeet: 5,
      depthFeet: 6,
    },
    outputs: [
      {
        name: 'Excavation (measured)',
        material: 'excavation',
        quantity: 50.97,
        unit: 'm³',
        rate: 150,
      },
    ],
  };
  const renderUnit = (unit: 'ft' | 'm', canViewCost = true) =>
    renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialEditor: { stage: 'Foundation', category: 'excavation' },
        initialDimensionUnit: unit,
        lines: [line],
        canViewCost,
      }),
    );
  it('renders only one add button and the selected quantity/rate unit', () => {
    const ft = renderUnit('ft');
    const metric = renderUnit('m');
    const table = (html: string) =>
      html.slice(
        html.indexOf('boq-volume-editor'),
        html.indexOf('boq-volume-total') + 600,
      );
    expect(table(ft)).toContain('Quantity (CFT)');
    expect(table(ft)).toContain('Rate / CFT');
    expect(table(ft)).toContain('4.2475');
    expect(table(ft)).not.toContain('Quantity (m³)');
    expect(table(metric)).toContain('Quantity (m³)');
    expect(table(metric)).toContain('Rate / m³');
    expect(table(metric)).not.toContain('Quantity (CFT)');
    expect((table(ft).match(/boq-volume-add/g) ?? []).length).toBe(1);
    expect(table(ft)).not.toContain('Input dimension unit');
    const toolbar =
      table(ft).match(/<div class="boq-volume-toolbar">[\s\S]*?<\/div>/)?.[0] ??
      '';
    expect(toolbar).toContain('aria-label="Dimension unit"');
    expect(toolbar).toContain('boq-volume-add');
    expect(table(ft)).toContain('Remove F1-F12');
    expect(table(ft)).toContain('1,800');
    expect(table(metric)).toContain('50.97');
    expect(table(ft)).toContain('₹7,646');
    expect(table(metric)).toContain('₹7,646');
  });
  it('keeps costs hidden without cost permission', () => {
    const html = renderUnit('ft', false);
    expect(html).not.toContain('Rate / CFT');
    expect(html).not.toContain('₹7,646');
  });
});

describe('shared compact work editors', () => {
  it('converts area and volume presentation without changing the amount', () => {
    for (const [source, selected, expected] of [
      ['m³', 'ft', 'CFT'],
      ['sqft', 'm', 'm²'],
      ['ft', 'm', 'm'],
      ['kg', 'm', 'kg'],
    ] as const) {
      const display = editorUnit(source, selected);
      expect(display.unit).toBe(expected);
      expect(10 * display.factor * (150 / display.factor)).toBeCloseTo(1500);
    }
  });
  it.each([
    [4, 'Foundation', 'footings', 'Footings'],
    [4, 'Foundation', 'columns', 'Columns'],
    [4, 'Foundation', 'plinth', 'Plinth Beam'],
    [7, 'Ground Floor', 'beams', 'Beams'],
    [7, 'Ground Floor', 'slab', 'Slab'],
    [7, 'Ground Floor', 'staircase', 'Staircase'],
    [8, 'Ground Floor', 'brickwork', 'Brickwork'],
    [8, 'Ground Floor', 'compound', 'Compound Wall'],
    [9, 'Ground Floor', 'doors', 'Doors &amp; Windows'],
    [10, 'Ground Floor', 'plaster', 'Plastering'],
    [10, 'Ground Floor', 'painting', 'Painting'],
    [11, 'Ground Floor', 'tiles', 'Tiles'],
    [11, 'Ground Floor', 'electrical', 'Electrical'],
    [11, 'Ground Floor', 'plumbing', 'Plumbing'],
  ] as const)(
    'renders compact cost review for stage %s %s %s',
    (step, stage, category, title) => {
      const html = renderToStaticMarkup(
        createElement(BoqStageBuilder, {
          ...base,
          initialStep: step,
          initialEditor: { stage, category },
          counts: measuredCounts(base.floors),
          floors: [
            {
              name: 'Ground Floor',
              areaSqft: 1000,
              lengthFeet: 40,
              widthFeet: 25,
              heightFeet: 11,
            },
          ],
        }),
      );
      expect(html).toContain('boq-compact-editor');
      expect(html).not.toContain('Input dimension unit');
      expect(html).toContain('aria-label="Dimension unit"');
      expect((html.match(/aria-label="Dimension unit"/g) ?? []).length).toBe(1);
      const toolbar =
        html.match(/<div class="boq-volume-toolbar">[\s\S]*?<\/div>/)?.[0] ??
        '';
      expect(toolbar).toContain('aria-label="Dimension unit"');
      if (
        [
          'footings',
          'columns',
          'plinth',
          'beams',
          'slab',
          'staircase',
          'brickwork',
          'tiles',
        ].includes(category)
      ) {
        expect(toolbar).toContain('boq-volume-add');
      }
      expect(html).toContain('aria-label="' + title + ' calculated costs"');
      expect(html).toContain('Total ' + title);
    },
  );
});

describe('floor-wise column cutting editor', () => {
  it('shows inherited grades and cut quantities even when offcuts cover the order', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialEditor: { stage: 'Foundation', category: 'columns' },
        design: {
          footings: [{ ...newFootingType(0), columnRefs: 'C1', count: 4 }],
          columns: [
            {
              label: 'C1',
              count: 4,
              floors: 0,
              widthIn: 9,
              depthIn: 12,
              bars: '4-12',
              tieDia: 8,
              tieSpacingIn: 6,
              footingLengthFeet: 5,
              footingWidthFeet: 5,
              footingThicknessIn: 12,
              footingBarDia: 12,
              footingBarSpacingIn: 6,
              bbs: {
                footingRef: 'F1',
                meshOffsetMm: 51,
                baseExtraMm: 0,
                roofExtraMm: 0,
              },
            },
          ],
          beams: [],
          plinthRunFeet: 0,
        },
        lines: [
          {
            id: 'column',
            name: 'Foundation columns',
            section: 'Foundation',
            kind: 'quote-columns',
            inputs: {},
            columnCuts: [
              {
                stage: 0,
                mark: 'C1-G1',
                diameter: 12,
                lengthMm: 7265,
                count: 8,
              },
            ],
            outputs: [
              {
                name: '12 mm TMT',
                quantity: 0,
                unit: 'rod',
                material: 'steel',
                source: 'Cut from opening offcuts',
                installedWeightKg: 15,
                order: '0 new rods',
              },
            ],
          },
        ],
      }),
    );
    expect(html).toContain('Column defaults');
    expect(html).toContain('Column IDs');
    expect(html).toContain('Similar columns');
    expect(html).not.toContain('Supplier stock rod length');
    expect(html).not.toContain('Cut loss per piece');
    expect(html).not.toContain('Floors served');
    expect(html).toContain('Fe500D');
    expect(html).not.toContain('<summary>Calculation details</summary>');
    expect(html).not.toContain('Linked footing type');
    expect(html).not.toContain('Calculated lap &amp; ring lengths');
    expect(html).toMatch(/aria-label="Cross-ties per level"[^>]*value="0"/);
    expect(html).toContain('data-caption="Per piece (ft)">23.84</td>');
    expect(html).toMatch(/boq-volume-qty">0</);
  });
});

describe('independent column stage editors and actionable checks', () => {
  const column = (stage: string, label: string) => ({
    stage,
    label,
    count: 2,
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
  const floors = [
    {
      name: 'Ground Floor',
      heightFeet: 11,
      areaSqft: 1000,
      lengthFeet: 25,
      widthFeet: 40,
    },
    {
      name: 'First Floor',
      heightFeet: 12.5,
      areaSqft: 1000,
      lengthFeet: 25,
      widthFeet: 40,
    },
  ];
  const render = (
    stage: string,
    columns: ReturnType<typeof column>[],
    lines: StageProps['lines'] = [],
  ) =>
    renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        floors,
        lines,
        steelSpecificationHref: '/dashboard/quotations/source-quote',
        initialStep: stage === 'Foundation' ? 4 : 7,
        initialEditor: { stage, category: 'columns' },
        design: { footings: [], columns, beams: [], plinthRunFeet: 0 },
      }),
    );
  it('shows only the selected floor entries without asking for a total number of floors', () => {
    const columns = [
      column('Foundation', 'ONLY-FOUNDATION'),
      column('Ground Floor', 'ONLY-GROUND'),
      column('First Floor', 'ONLY-FIRST'),
    ];
    const html = render('Ground Floor', columns);
    expect(html).toContain('value="ONLY-GROUND"');
    expect(html).not.toContain('value="ONLY-FOUNDATION"');
    expect(html).not.toContain('value="ONLY-FIRST"');
    expect(html).not.toContain('Floors served');
    expect(html).toMatch(
      /aria-label="ONLY-GROUND column height \(ft\)"[^>]*placeholder="Auto: 11"/,
    );
    expect(html).not.toContain('Depth to footing bottom (ft)');
    expect(html).toContain('Stops at this floor');
    const topFloor = render('First Floor', columns);
    expect(topFloor).not.toContain('Stops at this floor');
    expect(topFloor).toMatch(
      /aria-label="ONLY-FIRST column height \(ft\)"[^>]*placeholder="Auto: 12.5"/,
    );
  });
  it('offers explicit copy instead of silently populating unentered floor quantities', () => {
    const html = render('Ground Floor', [
      column('Foundation', 'FOUNDATION-TYPE'),
    ]);
    expect(html).toContain('Copy column details from Foundation');
    expect(html).not.toContain('value="FOUNDATION-TYPE"');
  });
  it('shows full issue reasons and a source quotation link without creating a review material', () => {
    const message =
      'Missing steel grade. ' +
      'This is the exact saved diagnostic. '.repeat(12) +
      'END-OF-DIAGNOSTIC';
    const html = render(
      'Foundation',
      [column('Foundation', 'C1')],
      [
        {
          id: 'columns',
          kind: 'quote-columns',
          name: 'Foundation columns',
          section: 'Foundation',
          inputs: {},
          outputs: [
            {
              name: 'Column BBS — review required',
              material: 'column_bbs_pending',
              quantity: 1,
              unit: 'review',
            },
          ],
          issues: [
            {
              code: 'steel_grade',
              severity: 'warning',
              stage: 'Foundation',
              column: 'C1',
              field: 'steel',
              message,
            },
          ],
        },
      ],
    );
    expect(html).toContain('Column estimate notes');
    expect(html).toContain('END-OF-DIAGNOSTIC');
    expect(html).toContain('/dashboard/quotations/source-quote');
    expect(html).toContain('Open quotation steel specification');
    expect(html).not.toContain('Column BBS — review required');
  });
  it('keeps assumptions out of actionable review and provides a column-details action for real errors', () => {
    const html = render(
      'Foundation',
      [column('Foundation', 'C1')],
      [
        {
          id: 'columns',
          kind: 'quote-columns',
          name: 'Foundation columns',
          section: 'Foundation',
          inputs: {},
          outputs: [],
          issues: [
            {
              code: 'assumption',
              severity: 'info',
              stage: 'Foundation',
              column: 'C1',
              field: 'drawing',
              message: 'INFORMATION-ONLY-MARKER',
            },
            {
              code: 'outgoing_lap',
              severity: 'error',
              stage: 'Foundation',
              column: 'C1',
              field: 'splice',
              message: 'Staggered laps need 1800 mm; only 1400 mm available.',
            },
          ],
        },
      ],
    );
    expect(html).not.toContain('INFORMATION-ONLY-MARKER');
    expect(html).toContain(
      'Staggered laps need 1800 mm; only 1400 mm available.',
    );
    expect(html).toContain('Open column details');
    expect(html).toContain('Incomplete — main steel pending');
  });
});

it.each([
  { unit: 'ft', perPiece: '11.48', total: '68.897638' },
  { unit: 'm', perPiece: '3.5', total: '21' },
] as const)(
  'displays the column cutting schedule in $unit',
  ({ unit, perPiece, total }) => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialDimensionUnit: unit,
        initialEditor: { stage: 'Foundation', category: 'columns' },
        lines: [
          {
            id: 'cols',
            section: 'Foundation',
            kind: 'quote-columns',
            name: 'Foundation columns',
            inputs: {},
            outputs: [
              {
                name: '12 mm TMT',
                material: 'steel',
                quantity: 2,
                unit: 'rod',
              },
              {
                name: 'Column concrete (M20) · volume only',
                quantity: 1,
                unit: 'm³',
                source:
                  'Reference volume only; site-mixed materials priced separately',
              },
            ],
            columnCuts: [
              {
                stage: 0,
                diameter: 12,
                lengthMm: 3500,
                count: 6,
                mark: 'C1-CUT-PIECES',
              },
            ],
            columnSplices: [
              {
                column: 'C1',
                stage: 'Ground Floor',
                batch: 1,
                group: 1,
                startMm: 762,
                endMm: 1371.6,
                areaPercent: 50,
                method: 'overlap',
              },
            ],
          },
        ],
      }),
    );
    expect(html).toContain('Foundation column cut quantities');
    expect(html).toContain('boq-column-cut-table');
    expect(html).not.toContain('Calculated lap elevations');
    expect(html).toContain(
      `<td>C1-CUT-PIECES</td><td data-caption="Dia. (mm)">12</td><td data-caption="Pieces">6</td><td data-caption="Per piece (${unit})">${perPiece}</td><td data-caption="Total (${unit})">${total}</td>`,
    );
    expect(html).toContain(
      `<th>Per piece (${unit})</th><th>Total (${unit})</th>`,
    );
    expect(html).toContain('Column concrete (M20) · volume only');
    expect(html).not.toContain(
      'Reference volume only; site-mixed materials priced separately',
    );
  },
);

it('removes Details from every column material row', () => {
  const materials = [
    {
      name: 'Cement',
      material: 'cement',
      unit: 'bag',
      source: 'M20 · provisional mix estimate · 8.06 bags/m³',
    },
    {
      name: 'Sand',
      material: 'sand',
      unit: 't',
      source: 'Sand volume conversion',
    },
    {
      name: '20 mm aggregate',
      material: 'aggregate',
      unit: 't',
      source: 'Aggregate volume conversion',
    },
    {
      name: 'Binding wire',
      material: 'binding_wire',
      unit: 'kg',
      source: '8 kg/tonne',
    },
  ];
  const html = renderToStaticMarkup(
    createElement(BoqStageBuilder, {
      ...base,
      initialEditor: { stage: 'Foundation', category: 'columns' },
      lines: [
        {
          id: 'column-materials',
          section: 'Foundation',
          kind: 'quote-columns',
          name: 'Foundation: 14 columns',
          inputs: {},
          outputs: [
            ...materials.map((material) => ({ ...material, quantity: 10 })),
            {
              name: '16 mm TMT',
              material: 'steel',
              quantity: 2,
              unit: 'rod',
              order: '2 new rods',
            },
          ],
        },
      ],
    }),
  );
  for (const { name, source } of materials) {
    expect(html).toContain(`<td>${name}</td>`);
    expect(html).not.toContain(source);
  }
  expect(html).not.toContain('2 new rods');
  expect(html).not.toContain('<summary>Details</summary>');
});

it('includes provisional main steel in BOQ totals and distinguishes allowances from a fabrication schedule', () => {
  const render = (initialStagePreview: boolean) =>
    renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialStagePreview,
        initialEditor: { stage: 'Foundation', category: 'columns' },
        lines: [
          {
            id: 'estimated-cols',
            section: 'Foundation',
            kind: 'quote-columns',
            name: 'Foundation columns',
            inputs: {},
            notes: 'DETAILED-COLUMN-FORMULA-NARRATIVE',
            outputs: [
              {
                name: '16 mm TMT',
                material: 'steel',
                quantity: 4,
                unit: 'rod',
                rate: 1000,
              },
            ],
            columnCuts: [
              {
                stage: 0,
                diameter: 16,
                lengthMm: 5000,
                count: 6,
                mark: 'C1-ALLOWANCE',
                estimated: true,
              },
            ],
            issues: [
              {
                code: 'outgoing_lap_estimate',
                severity: 'info',
                stage: 'Foundation',
                column: 'C1',
                field: 'splice',
                message:
                  'BOQ includes main steel; splice positions remain unresolved.',
                lapFit: {
                  stage: 'Ground Floor',
                  lapMm: 1396,
                  requiredMm: 3211,
                  availableMm: 1287,
                },
              },
            ],
          },
        ],
      }),
    );
  const html = render(false);
  expect(html).toContain('Calculated');
  expect(html).not.toContain('BOQ calculated — layout notes');
  expect(html).toContain('Foundation column steel quantity allowances');
  expect(html).toContain('Per piece (ft)');
  expect(html).toContain('Estimated length');
  expect(html).not.toContain('Splice detail required before cutting');
  expect(html).not.toContain('10.53 ft needed, 4.22 ft available');
  expect(html).not.toContain('Calculated lap elevations');
  expect(html).toContain('<summary>Cut quantities</summary>');
  expect(html).not.toContain('<summary>Fabrication checks</summary>');
  const cutSection = html.match(
    /<summary>Cut quantities<\/summary>.*?<\/details>/,
  )?.[0];
  expect(cutSection).toContain('Estimated length');
  expect(cutSection).not.toContain('Splice detail required before cutting');
  expect(html).not.toContain('Cutting quantities &amp; formula notes');
  expect(html).not.toContain('Layout calculation details — informational');
  expect(html).not.toContain('DETAILED-COLUMN-FORMULA-NARRATIVE');
  expect(html).not.toContain('splice positions remain unresolved.');
  expect(html).not.toContain('Column checks — action needed');
  expect(html).not.toContain('main steel pending');
  expect(html).not.toContain('Calculated subtotal — incomplete');
  expect(html).not.toContain('Foundation column cut quantities');
  const preview = render(true);
  expect(preview).toContain(
    'Column steel estimate includes splice allowances.',
  );
  expect(preview).not.toContain('Column splice fit needs review');
  expect(preview).not.toContain('Splice detail required before cutting');
  expect(preview).not.toContain('incomplete');
});

describe('simple column quantity entry', () => {
  const column = {
    stage: 'Foundation',
    label: 'C1-C14',
    count: 14,
    floors: 0,
    widthIn: 9,
    depthIn: 15,
    bars: '2-16+2-12',
    tieDia: 8,
    tieSpacingIn: 6,
    footingLengthFeet: 5,
    footingWidthFeet: 5,
    footingThicknessIn: 12,
    footingBarDia: 12,
    footingBarSpacingIn: 6,
  };
  const footing = {
    ...newFootingType(0),
    label: 'F1',
    columnRefs: 'C1-C14',
    count: 14,
    thicknessIn: 12,
  };
  const settings = normalizeStructuralSettings({
    foundationDepthFeet: 5,
    plinthHeightFeet: 2,
  });
  const input = {
    columns: [column],
    footings: [footing],
    beams: [],
    floors: [{ name: 'Ground Floor', heightFeet: 11 }] as BoqFloor[],
    settings,
    concreteMix: normalizeConcreteMix({ defaultGrade: 20 }),
    steelGrade: 'Fe550',
    stockMm: 12000,
    cutLossMm: 0,
  };
  it('shows the actual footing-top height and follows the inherited floor height', () => {
    expect(columnEntryHeightFeet(input, column)).toBe(6);
    expect(
      columnEntryHeightFeet(input, { ...column, stage: 'Ground Floor' }),
    ).toBe(11);
    expect(
      columnEntryHeightFeet({ ...input, footings: [] }, column),
    ).toBeUndefined();
  });
  it('renders editable height and exact saved cut overrides', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialEditor: { stage: 'Foundation', category: 'columns' },
        initialDimensionUnit: 'm',
        design: {
          columns: [
            {
              ...column,
              heightFeet: 6.25,
              ringsPerLevel: 2,
              cutOverrides: {
                'B1-G1:16': { count: 7, lengthMm: 3125 },
                'B1-R2:8': { lengthMm: 800 },
              },
            },
          ],
          footings: [footing],
          beams: [],
          plinthRunFeet: 0,
        },
        lines: [
          {
            id: 'cols',
            section: 'Foundation',
            kind: 'quote-columns',
            name: 'Foundation columns',
            inputs: {},
            outputs: [
              {
                name: '16 mm TMT',
                material: 'steel',
                quantity: 4,
                unit: 'rod',
              },
            ],
            columnCuts: [
              {
                stage: 0,
                diameter: 16,
                lengthMm: 3500,
                count: 6,
                mark: 'Foundation:C1-C14-B1-G1',
                estimated: true,
              },
              {
                stage: 0,
                diameter: 8,
                lengthMm: 1000,
                count: 14,
                mark: 'Foundation:C1-C14-B1-R2',
              },
            ],
          },
        ],
      }),
    );
    expect(html).toMatch(
      /aria-label="C1-C14 column height \(m\)"[^>]*value="1.905"/,
    );
    expect(html).toMatch(
      /aria-label="C1-C14 · Main bars · Splice group 1 · Batch 1 Ø16 pieces"[^>]*value="7"/,
    );
    expect(html).toMatch(
      /aria-label="C1-C14 · Main bars · Splice group 1 · Batch 1 Ø16 per piece \(m\)"[^>]*value="3.125"/,
    );
    expect(html).not.toContain('Foundation:C1-C14-B1-G1');
    expect(html).toContain('<option value="2" selected="">2 rings</option>');
    expect(html).toMatch(
      /aria-label="C1-C14 · Ring 2 · Batch 1 Ø8 per piece \(m\)"[^>]*value="0.8"/,
    );
    expect(html).toContain('data-caption="Total (m)">21.875</td>');
    expect(html).toContain('<small>Entered length · BOQ estimate</small>');
    expect(html).toContain('<small>Entered length</small>');
    expect(html).toContain('Cut total: 21.875 m · 34.57 kg');
    expect(html).toContain('<th>Purchase qty</th>');
    expect(html).toContain('boq-volume-qty">4</strong>');
  });
  it('shows mixed main bars and saved cross-tie counts without a calculation panel', () => {
    const html = renderToStaticMarkup(
      createElement(BoqStageBuilder, {
        ...base,
        initialEditor: { stage: 'Foundation', category: 'columns' },
        structuralSettings: settings,
        lines: [
          {
            id: 'footing-summary',
            name: 'Footings',
            section: 'Foundation',
            kind: 'quote-footings',
            inputs: {},
            outputs: [{ name: 'Cement', quantity: 10, unit: 'bag' }],
          },
        ],
        design: {
          columns: [{ ...column, bbs: { crossTieCount: 2 } }],
          footings: [footing],
          beams: [],
          plinthRunFeet: 0,
        },
      }),
    );
    const card = html.slice(
      html.indexOf('class="boq-stage-subcard boq-column-card"'),
    );
    expect(card).toContain('Column IDs');
    expect(card).toContain('Similar columns');
    expect(card).toContain('C1-C14 reinforcement set 1 bar diameter');
    expect(card).toContain('C1-C14 reinforcement set 2 bar diameter');
    expect(card).toContain('Ring spacing');
    expect(card).toMatch(/aria-label="Cross-ties per level"[^>]*value="2"/);
    expect(card).toMatch(
      /aria-label="C1-C14 column height \(ft\)"[^>]*placeholder="Auto: 6"/,
    );
    expect(card).not.toContain('<summary>Calculation details</summary>');
    expect(card).not.toContain('Use automatic formulas');
    expect(html).not.toContain('aria-label="Footings measurements"');
    expect(html).toContain('View or edit Footings on Foundation');
    expect(html).not.toContain('Purchase settings');
    const preview = html.slice(html.indexOf('<aside'));
    expect(preview).not.toContain('Steel orders reuse');
    expect(preview).not.toContain('Main-steel quantity and cost');
  });
});
