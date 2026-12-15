import { describe, expect, it } from 'vitest';
import {
  CUTLIST_ITEMS,
  createCutlistPanel,
  cutlistAccessoryPanels,
  cutlistDrawerPanels,
  cutlistPanels,
  cutlistShelfPanels,
  DEFAULT_CUTLIST_OPTIONS,
  resolveCutlistOptions,
  withUnitFinish,
} from './interior-cutlist';
import { BOARD_SIZES, optimizeBoardLayout } from './board-optimizer';
import { buildFactoryLabels } from './factory-labels';
import { manufacturingForPanel } from './manufacturing-rules';
import { generateWardrobePanels, wardrobeDefaults } from './wardrobe-cutlist';

describe('wardrobe unit entry', () => {
  const wardrobe = CUTLIST_ITEMS.find((item) => item.key === 'wardrobe')!;
  const defaults = DEFAULT_CUTLIST_OPTIONS;

  it('generates only the carcass and shutters when optional pieces are off', () => {
    const entry = wardrobeDefaults(wardrobe, defaults);
    const panels = generateWardrobePanels(wardrobe, entry, {
      ...defaults,
      unitVariant: 'tandem2',
      fullDrawerCount: 3,
    });
    expect(panels.map(({ code }) => code)).toEqual([
      'WR-LV',
      'WR-RV',
      'WR-TOP',
      'WR-BOT',
      'WR-BP',
      'WR-SH-1',
      'WR-SH-2',
    ]);
    expect(panels.every((panel) => panel.machining.length === 0)).toBe(true);
  });

  it('generates explicit shelf, drawer, skirting and filler pieces with their own finishes', () => {
    const entry = {
      ...wardrobeDefaults(wardrobe, defaults),
      quantity: 2,
      shelves: [
        { kind: 'loose', bay: 'Left', height: 900, width: 560, depth: 540 },
        { kind: 'fixed', bay: 'Right', height: 1200, width: 570, depth: 550 },
      ],
      drawerType: 'half',
      drawers: 1,
      skirting: 'both-sides',
      skirtingHeight: 100,
      skirtingLength: 1195,
      fillers: [
        { position: 'Left', height: 2100, width: 75, quantity: 2 },
        { position: 'Top', height: 45, width: 1200, quantity: 1 },
      ],
    } as const;
    const panels = generateWardrobePanels(
      wardrobe,
      {
        ...entry,
        shelves: [...entry.shelves],
        fillers: [...entry.fillers],
      },
      withUnitFinish(
        { ...defaults, includeMachining: true },
        {
          innerLaminate: 'White',
          outerLaminate: 'Oak',
          shutterLaminateIn: 'White',
          shutterLaminateOut: 'Green',
          edgeBandThickness: 2,
        },
      ),
    );
    const find = (code: string) => panels.find((panel) => panel.code === code);
    expect(find('WR-SF-L-1')).toMatchObject({
      panel: 'Loose shelf · Left · 900 mm from bottom',
      length: 560,
      width: 540,
      quantity: 2,
      hardwareItems: [
        expect.objectContaining({ type: 'shelf_pin', quantity: 4 }),
      ],
      machining: [],
    });
    expect(
      find('WR-SF-F-2')?.machining.map(({ operation }) => operation),
    ).toEqual([
      'Minifix connector hole',
      'Minifix connector hole',
      'Wooden dowel hole',
      'Wooden dowel hole',
      'Wooden dowel hole',
      'Wooden dowel hole',
    ]);
    expect(find('WARDROBE-DH1-FRONT')?.quantity).toBe(2);
    expect(find('WARDROBE-DH1-BOTTOM')?.machining).toEqual([]);
    expect(find('WR-SH-1')).toMatchObject({
      innerLaminate: 'White',
      outerLaminate: 'Green',
      edgeBanding: { L1: { material: 'Green', thickness: 2 } },
    });
    expect(find('WR-SKIRT-F')).toMatchObject({
      length: 1195,
      width: 100,
      quantity: 2,
    });
    expect(find('WR-SKIRT-L')).toMatchObject({ length: 600, width: 100 });
    expect(find('WR-SKIRT-R')).toMatchObject({ length: 600, width: 100 });
    expect(find('WR-FILL-LEFT-1')).toMatchObject({
      length: 2100,
      width: 75,
      quantity: 4,
      machining: [],
      // Since #664, fillers take the carcass outer laminate, not the shutter's.
      outerLaminate: 'Oak',
    });
    expect(find('WR-FILL-TOP-2')).toMatchObject({
      length: 1200,
      width: 45,
      machining: [],
    });
  });

  it('inherits the unit finish on shutters and respects explicit edge rules', () => {
    const options = withUnitFinish(
      {
        ...defaults,
        panelEdgeBandingRules: {
          'wardrobe:WR-SH-*': {
            L1: { material: '' },
            L2: { material: 'Walnut' },
            W1: { material: '' },
            W2: { material: 'No edge band' },
          },
        },
      },
      { outerLaminate: 'Oak', edgeBandThickness: 1.5 },
    );
    const shutter = generateWardrobePanels(
      wardrobe,
      wardrobeDefaults(wardrobe, defaults),
      options,
    ).find(({ code }) => code === 'WR-SH-1');

    expect(shutter).toMatchObject({
      outerLaminate: 'Oak',
      edgeBanding: {
        L1: { material: 'Oak', thickness: 1.5 },
        L2: { material: 'Walnut', thickness: 1.5 },
        W2: { material: 'No edge band' },
      },
    });
  });

  it('uses independent carcass and shutter edge thickness in cuts and edging', () => {
    const options = withUnitFinish(
      {
        ...defaults,
        edgeBandThicknessAffectsCutSize: true,
        panelClearanceRules: {
          'wardrobe:WR-SH-*': [
            {
              name: 'Shutter edge allowance',
              L: 0,
              W: 0,
              Lply: 0,
              Wply: 0,
              Ledge: 1,
            },
          ],
        },
      },
      { edgeBandThickness: 0.8, shutterEdgeBandThickness: 2 },
    );
    const entry = wardrobeDefaults(wardrobe, defaults);
    const panels = generateWardrobePanels(wardrobe, entry, options);
    const shared = generateWardrobePanels(wardrobe, entry, {
      ...options,
      shutterEdgeBandThicknessOverride: 0.8,
    });
    const carcass = panels.find(({ code }) => code === 'WR-LV')!;
    const shutter = panels.find(({ code }) => code === 'WR-SH-1')!;
    expect(carcass.edgeBanding.L1.thickness).toBe(0.8);
    expect(shutter.edgeBanding.L1).toMatchObject({
      thickness: 2,
      dimension: shutter.length,
    });
    expect(shutter.length).toBeCloseTo(
      shared.find(({ code }) => code === 'WR-SH-1')!.length - 3 * (2 - 0.8),
    );
  });

  it('makes three sliding glass shutters with polished edges and without hinge drilling', () => {
    const panels = generateWardrobePanels(
      wardrobe,
      {
        ...wardrobeDefaults(wardrobe, defaults),
        opening: 'sliding',
        doors: 3,
        doorType: 'Glass',
        glassThickness: 8,
      },
      defaults,
    );
    const shutters = panels.filter((panel) => panel.code.startsWith('WR-SH-'));
    expect(shutters).toHaveLength(3);
    for (const panel of shutters) {
      expect(panel).toMatchObject({
        material: '8 mm glass',
        innerLaminate: '',
        outerLaminate: '',
        machining: [],
        edgeBanding: { L1: { code: 'POLISHED' } },
      });
    }
  });
});

describe('interior cutlist generators', () => {
  it('can turn off cabinet shutter edging while retaining carcass edging', () => {
    const cabinet = CUTLIST_ITEMS.find(({ key }) => key === 'kitchen_base')!;
    const options = withUnitFinish(DEFAULT_CUTLIST_OPTIONS, {
      edgeBandThickness: 1,
      shutterEdgeBandThickness: 0,
    });
    const panels = cutlistPanels(cabinet, cabinet.defaults, 1, {
      ...options,
      doorCount: 2,
    });
    expect(
      panels.find(({ code }) => code.endsWith('-LV'))?.edgeBanding.L1.thickness,
    ).toBe(1);
    expect(
      panels.find(({ panel }) => panel.toLowerCase().includes('shutter'))
        ?.edgeBanding.L1.material,
    ).toBe('No edge band');
  });

  it('creates explicit wardrobe sides, tops, bottom, back and shutters', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const dimensions = { width: 1200, height: 2100, depth: 600 };
    expect(
      cutlistPanels(item, dimensions, 1).some((row) =>
        row.code.includes('SF-'),
      ),
    ).toBe(false);
    const rows = [
      ...cutlistPanels(item, dimensions, 1),
      ...cutlistShelfPanels(item, dimensions, 1),
    ];
    expect(rows.map((row) => row.code)).toEqual([
      'WR-LV',
      'WR-RV',
      'WR-TOP',
      'WR-BOT',
      'WR-BP',
      'WR-SH-1',
      'WR-SH-2',
      'WR-SF-F-1',
      'WR-SF-F-2',
      'WR-SF-F-3',
      'WR-SF-F-4',
    ]);
    expect(rows.reduce((sum, row) => sum + row.quantity, 0)).toBe(11);
  });

  it('scales every panel quantity by cabinet count', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'kitchen_base')!;
    const rows = cutlistPanels(
      item,
      { width: 900, height: 720, depth: 560 },
      3,
    );
    expect(rows.find((row) => row.code === 'KB-LV')?.quantity).toBe(3);
    expect(rows.find((row) => row.code === 'KB-RV')?.quantity).toBe(3);
    expect(rows.find((row) => row.code === 'KB-SH-1')?.quantity).toBe(3);
  });

  it('generates configurable centre verticals, tie rails and drawer dummies', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'kitchen_base')!;
    const panels = cutlistPanels(item, item.defaults, 1, {
      centerVerticalCount: 1,
      tieCount: 2,
      tieHeight: 100,
    });
    expect(panels.map((row) => row.code)).toEqual(
      expect.arrayContaining(['KB-CV-1', 'KB-TIE-1', 'KB-TIE-2']),
    );
    expect(panels.find((row) => row.code === 'KB-CV-1')).toMatchObject({
      panel: 'Centre vertical panel',
      length: 684,
      width: 520,
    });

    const drawers = cutlistDrawerPanels(item, item.defaults, 1, {
      drawerDummyCount: 2,
      drawerDummyHeight: 200,
    });
    expect(
      drawers.filter((row) => row.panel === 'Drawer dummy / false front'),
    ).toHaveLength(2);
    expect(
      drawers.find((row) => row.code === 'KITCHEN_BASE-DUMMY-1'),
    ).toMatchObject({
      length: 200,
      width: 50,
    });
  });

  it('keeps named factory materials in board grouping', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const rows = cutlistPanels(item, item.defaults, 1, {
      carcassMaterial: '16MM - HDHMR - H/W',
      backingMaterial: '9MM - HDHMR - H/W',
    });
    expect(rows.find((row) => row.code === 'WR-LV')?.material).toBe(
      '18 mm 16MM - HDHMR - H/W',
    );
    expect(rows.find((row) => row.code === 'WR-BP')?.material).toBe(
      '6 mm 9MM - HDHMR - H/W',
    );
  });

  it('packs panels into boards, records placements and rotates when required', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const dimensions = { width: 1200, height: 2100, depth: 600 };
    const panels = [
      ...cutlistPanels(item, dimensions, 1),
      ...cutlistShelfPanels(item, dimensions, 1),
    ];
    const layouts = optimizeBoardLayout(panels, BOARD_SIZES[0]!);
    expect(layouts.length).toBeGreaterThan(0);
    expect(layouts.flatMap((layout) => layout.placements)).toHaveLength(11);
    expect(
      layouts.every(
        (layout) => layout.wastePercent >= 0 && layout.wastePercent <= 100,
      ),
    ).toBe(true);
  });

  it('supports the complete interior unit catalog', () => {
    const keys = CUTLIST_ITEMS.map((item) => item.key);
    expect(keys).toEqual([
      'wardrobe',
      'kitchen_base',
      'kitchen_overhead',
      'kitchen_platform',
      'kitchen_loft',
      'loft',
      'individual',
      'crockery',
      'overhead',
      'tall_unit',
      'shoe_unit',
      'tv_unit',
      'pooja_unit',
      'study_unit',
    ]);
    for (const item of CUTLIST_ITEMS) {
      const rows = cutlistPanels(item, item.defaults, 1);
      expect(rows.length, item.key).toBeGreaterThan(0);
      expect(
        rows.every((row) => row.quantity > 0),
        item.key,
      ).toBe(true);
    }
  });

  it('applies manufacturing choices to every generated panel', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const rows = cutlistPanels(item, item.defaults, 1, {
      ...DEFAULT_CUTLIST_OPTIONS,
      innerLaminate: 'Grey laminate',
      innerLaminateThickness: 0.8,
      outerLaminate: 'Walnut laminate',
      outerLaminateThickness: 1.5,
      matchLaminateSides: false,
      plyThickness: 12,
      backingThickness: 9,
      backPanelThickness: 9,
      doorCount: 3,
      construction: 'frame',
      grain: 'width',
      hardware: 'Hettich',
      finish: 'Acrylic',
    });
    expect(
      rows
        .filter((row) => row.panel !== 'Back panel')
        .every((row) => row.thickness === 12),
    ).toBe(true);
    expect(rows.find((row) => row.panel === 'Back panel')?.thickness).toBe(9);
    expect(rows.every((row) => row.backingThickness === 9)).toBe(true);
    expect(rows.every((row) => row.innerLaminate === 'Grey laminate')).toBe(
      true,
    );
    expect(rows.every((row) => row.innerLaminateThickness === 0.8)).toBe(true);
    expect(rows.every((row) => row.outerLaminate === 'Walnut laminate')).toBe(
      true,
    );
    expect(rows.every((row) => row.outerLaminateThickness === 1.5)).toBe(true);
    expect(rows.every((row) => row.laminateApplication === 'pre-cut')).toBe(
      true,
    );
    expect(rows.every((row) => !row.matchLaminateSides)).toBe(true);
    expect(rows.every((row) => row.construction === 'frame')).toBe(true);
    expect(rows.every((row) => row.hardware === 'Hettich')).toBe(true);
    expect(rows.every((row) => row.finish === 'Acrylic')).toBe(true);
    expect(rows.filter((row) => row.code.startsWith('WR-SH-'))).toHaveLength(3);
    expect(rows.find((row) => row.code === 'WR-LV')?.grain).toBe('width');
  });

  it('creates Minifix, shelf-pin and hinge drilling instructions', () => {
    const machiningOptions = {
      ...DEFAULT_CUTLIST_OPTIONS,
      includeMachining: true,
      minifixCamEndOffset: 75,
      minifixCamSideOffset: 45,
    };
    const instructions = manufacturingForPanel(
      'wardrobe',
      'Side panel',
      2100,
      600,
      machiningOptions,
    );
    expect(instructions.hardwareItems.map((item) => item.type)).toContain(
      'minifix',
    );
    expect(
      instructions.machining.filter(
        (item) => item.operation === 'Minifix cam hole',
      ),
    ).toHaveLength(4);
    expect(instructions.machining[0]).toMatchObject({ x: 75, y: 45 });

    const shelf = manufacturingForPanel(
      'wardrobe',
      'Shelf',
      1164,
      560,
      machiningOptions,
    );
    expect(
      shelf.machining.filter(
        (item) => item.operation === 'Minifix connector hole',
      ),
    ).toHaveLength(2);
    expect(
      shelf.machining.filter((item) => item.operation === 'Shelf pin hole'),
    ).toHaveLength(4);

    const shutter = manufacturingForPanel(
      'wardrobe',
      'Shutter',
      2100,
      598,
      machiningOptions,
    );
    expect(shutter.hardwareItems.map((item) => item.type)).toContain('hinge');
    expect(
      shutter.machining.filter((item) => item.operation === 'Hinge cup hole'),
    ).toHaveLength(3);
  });

  it('emits configurable edge-band sides, grooves and hole dimensions', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const panel = createCutlistPanel(
      item,
      'Side panel',
      'WR-LV',
      2100,
      600,
      1,
      1,
      {
        edgeBandingPreset: 'lengths',
        edgeBandingMaterial: 'CARCASS EDGE BAND 0.8',
        groovePreset: 'groove-2side',
        includeMachining: true,
        grooveDepth: 6,
        grooveWidth: 4,
        grooveOffset: 12,
        minifixCamDiameter: 20,
        minifixCamDepth: 14,
      },
    );
    expect(panel.edge).toContain('L1/L2');
    expect(panel.edge).not.toContain('W1/W2');
    expect(
      panel.machining.filter((operation) => operation.operation === 'Groove'),
    ).toHaveLength(2);
    expect(
      panel.machining.find(
        (operation) => operation.operation === 'Minifix cam hole',
      ),
    ).toMatchObject({
      diameter: 20,
      depth: 14,
    });
  });

  it('supports a separate shutter finish for visible panels and side overrides', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const rows = cutlistPanels(item, item.defaults, 1, {
      shutterFinishSeparate: true,
      shutterLaminateIn: 'Grey laminate',
      shutterLaminateOut: 'Walnut laminate',
      shutterLaminateThickness: 1.5,
      shutterSide: 'both',
    });
    expect(rows.find((row) => row.code === 'WR-SH-1')).toMatchObject({
      innerLaminate: 'Grey laminate',
      outerLaminate: 'Walnut laminate',
      innerLaminateThickness: 1.5,
      outerLaminateThickness: 1.5,
    });
    expect(rows.find((row) => row.code === 'WR-LV')).toMatchObject({
      innerLaminate: 'Grey laminate',
      outerLaminate: 'Walnut laminate',
    });
  });

  it('keeps backing panels in their own material board group', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'tv_unit')!;
    const panels = cutlistPanels(item, item.defaults, 1);
    const layouts = optimizeBoardLayout(panels, BOARD_SIZES[0]!);
    const materials = new Set(layouts.map((layout) => layout.material));
    expect(materials).toContain('18 mm plywood');
    expect(materials).toContain('6 mm backing panel');
    expect(
      layouts
        .find((layout) => layout.material === '6 mm backing panel')
        ?.placements.every((placement) => placement.label === 'Back panel'),
    ).toBe(true);
  });

  it('generates a factory-ready back panel for every supported carcass unit', () => {
    for (const item of CUTLIST_ITEMS) {
      const rows = cutlistPanels(item, item.defaults, 1);
      expect(rows.length, item.key).toBeGreaterThan(0);
      const back = rows.find((row) => row.panel === 'Back panel');
      expect(back, item.key).toBeDefined();
      expect(back?.thickness, item.key).toBe(6);
      expect(back?.grain, item.key).toBe('none');
      expect(back?.edge, item.key).toBe('No edge band');
    }
  });

  it('keeps fixed grain panels from being rotated during optimization', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const panel = createCutlistPanel(
      item,
      'Grain test',
      'GRAIN-01',
      1100,
      500,
      1,
      1,
      {
        grain: 'length',
      },
    );
    const layouts = optimizeBoardLayout([panel], BOARD_SIZES[0]!);
    expect(layouts[0]?.placements[0]?.rotated).toBe(false);
  });

  it('defaults factory labels to a compact thermal size', () => {
    expect(DEFAULT_CUTLIST_OPTIONS.labelWidthMm).toBe(62);
    expect(DEFAULT_CUTLIST_OPTIONS.labelHeightMm).toBe(29);
  });

  it('generates 2 and 3 explicit sliding shutter panels with overlap sizing', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const two = cutlistPanels(item, item.defaults, 1, {
      doorStyle: 'sliding',
      slidingDoorCount: 2,
      slidingDoorOverlap: 16,
    });
    const three = cutlistPanels(item, item.defaults, 1, {
      doorStyle: 'sliding',
      slidingDoorCount: 3,
      slidingDoorOverlap: 16,
    });
    expect(
      two.filter((row) => row.code.startsWith('WR-SH-')).map((row) => row.code),
    ).toEqual(['WR-SH-1', 'WR-SH-2']);
    expect(
      three
        .filter((row) => row.code.startsWith('WR-SH-'))
        .map((row) => row.code),
    ).toEqual(['WR-SH-1', 'WR-SH-2', 'WR-SH-3']);
    expect(two.find((row) => row.code === 'WR-SH-1')?.width).toBe(608);
    expect(three.find((row) => row.code === 'WR-SH-1')?.width).toBe(411);
  });

  it('generates sliding dummy rails and loft patti rails', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const sliding = cutlistPanels(item, item.defaults, 1, {
      doorStyle: 'sliding',
      slidingDoorCount: 2,
      slidingDummyCount: 2,
      slidingDummyLength: 1964,
      slidingDummyWidth: 98,
    });
    expect(
      sliding.filter(
        (row) => row.panel === 'Sliding shutter dummy / track rail',
      ),
    ).toHaveLength(2);
    expect(sliding.find((row) => row.code === 'WR-SL-DUMMY-1')).toMatchObject({
      length: 1964,
      width: 98,
    });

    const patti = cutlistAccessoryPanels(item, item.defaults, 1, {
      pattiCount: 2,
      pattiLength: 2376,
      pattiHeight: 100,
    });
    expect(
      patti.filter((row) => row.panel === 'Patti / loft rail'),
    ).toHaveLength(2);
    expect(patti[0]).toMatchObject({
      code: 'WARDROBE-PATTI-1',
      length: 2376,
      width: 100,
    });
  });

  it('supports ZIP unit variants, shutter rows and top extension depth', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'loft')!;
    const open = cutlistPanels(item, item.defaults, 1, { unitVariant: 'open' });
    expect(open.some((row) => row.panel.includes('Shutter'))).toBe(false);

    const framePattas = cutlistPanels(item, item.defaults, 1, {
      unitVariant: 'frame',
      framePattaWidth: 100,
    });
    expect(
      framePattas.filter((row) => row.panel.startsWith('Frame patta')),
    ).toHaveLength(4);

    const top = cutlistPanels(item, item.defaults, 1, {
      unitVariant: 'top_extended',
      topExtensionDepth: 120,
      shutterRowCount: 3,
      doorCount: 2,
    });
    expect(top.find((row) => row.code === 'LF-TOP')?.width).toBe(680);
    expect(top.filter((row) => row.code.startsWith('LF-SH-R'))).toHaveLength(6);
    expect(
      top
        .filter((row) => row.code.startsWith('LF-SH-R'))
        .every((row) => row.length === 193),
    ).toBe(true);
  });

  it('generates a real corner unit instead of a rectangular box', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const options = {
      unitVariant: 'corner' as const,
      cornerLeftWidth: 700,
      cornerRightWidth: 650,
      cornerReturnDepth: 600,
      cornerPostWidth: 75,
      cornerShutterCount: 2,
      shelfPlanMode: 'manual' as const,
      fullFixedShelfCount: 1,
    };
    const panels = cutlistPanels(item, item.defaults, 1, options);
    expect(panels.map((row) => row.code)).toEqual(
      expect.arrayContaining([
        'WR-COR-LV',
        'WR-COR-RV',
        'WR-COR-L-TOP',
        'WR-COR-R-TOP',
        'WR-COR-L-BOT',
        'WR-COR-R-BOT',
        'WR-COR-BP-L',
        'WR-COR-BP-R',
        'WR-COR-POST',
        'WR-COR-SH-1',
        'WR-COR-SH-2',
      ]),
    );
    expect(
      panels
        .filter((row) => row.panel.toLowerCase().includes('back panel'))
        .every((row) => row.thickness === 6),
    ).toBe(true);
    const shelves = cutlistShelfPanels(item, item.defaults, 1, options);
    expect(shelves.map((row) => row.code)).toEqual([
      'WR-COR-SF-L-1',
      'WR-COR-SF-R-1',
    ]);
  });

  it('creates one small label per optimized cut piece', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const panels = [
      ...cutlistPanels(item, item.defaults, 1, {
        laminateApplication: 'post-cut',
        matchLaminateSides: true,
      }),
      ...cutlistShelfPanels(item, item.defaults, 1, {
        laminateApplication: 'post-cut',
        matchLaminateSides: true,
      }),
    ];
    const labels = buildFactoryLabels(
      optimizeBoardLayout(panels, BOARD_SIZES[0]!),
    );
    expect(labels).toHaveLength(11);
    expect(
      labels.every((label) => label.laminateApplication === 'post-cut'),
    ).toBe(true);
    expect(labels.every((label) => label.dimensions.endsWith(' mm'))).toBe(
      true,
    );
  });

  it('supports single panels and drawer channel deductions', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'kitchen_base')!;
    const single = createCutlistPanel(
      item,
      'Filler panel',
      'FILLER-01',
      725,
      80,
      1,
      1,
    );
    expect(single.length).toBe(725);
    expect(single.width).toBe(80);

    const drawers = cutlistDrawerPanels(item, item.defaults, 1, {
      drawerCount: 2,
      deductions: {
        ...DEFAULT_CUTLIST_OPTIONS.deductions,
        drawerChannelDeduction: 40,
      },
    });
    expect(drawers).toHaveLength(10);
    expect(drawers[0]?.width).toBe(864);
    expect(drawers.find((row) => row.panel === 'Drawer back')?.width).toBe(788);
    expect(drawers.find((row) => row.panel === 'Drawer bottom')).toMatchObject({
      length: 788,
      width: 490,
    });
    expect(drawers.every((row) => row.quantity > 0)).toBe(true);
  });

  it('uses exact manual shelf and platform divider counts without hidden duplicates', () => {
    const wardrobe = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const shelves = cutlistShelfPanels(wardrobe, wardrobe.defaults, 1, {
      shelfPlanMode: 'manual',
      fullFixedShelfCount: 2,
      fullLooseShelfCount: 1,
    });
    expect(
      shelves.filter((row) => row.panel === 'Full fixed shelf'),
    ).toHaveLength(2);
    expect(
      shelves.filter((row) => row.panel === 'Full loose shelf'),
    ).toHaveLength(1);
    expect(shelves).toHaveLength(3);

    const platform = CUTLIST_ITEMS.find(
      (entry) => entry.key === 'kitchen_platform',
    )!;
    const panels = cutlistPanels(platform, platform.defaults, 1, {
      platformDividerCount: 4,
    });
    expect(
      panels.filter((row) => row.panel === 'Platform divider'),
    ).toHaveLength(4);
  });

  it('applies saved laminate, grain and panel clearance settings', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'kitchen_base')!;
    const options = resolveCutlistOptions({
      laminateLibrary: ['Ivory Oak'],
      panelGrainRules: { 'kitchen_base:KB-SIDE': 'width' },
      panelClearanceRules: {
        'kitchen_base:KB-SIDE': [
          { name: 'Side clearance', L: 10, W: 20, Lply: 1, Wply: 0 },
        ],
      },
    });
    const panel = createCutlistPanel(
      item,
      'Side panel',
      'KB-SIDE',
      720,
      560,
      1,
      1,
      options,
    );
    expect(panel.length).toBe(692);
    expect(panel.width).toBe(540);
    expect(panel.grain).toBe('width');
    expect(options.laminateLibrary).toContain('Ivory Oak');
  });

  it('applies exact per-side edging and deducts its thickness from the board cut size', () => {
    const wardrobe = CUTLIST_ITEMS.find(({ key }) => key === 'wardrobe')!;
    const dimensions = { ...wardrobe.defaults, depth: 450 };
    const rows = cutlistPanels(wardrobe, dimensions, 1, {
      edgeBandingPreset: 'none',
      edgeBandThicknessAffectsCutSize: true,
      panelEdgeBandingRules: {
        'wardrobe:WR-LV': {
          L1: { material: 'Front oak edge', thickness: 1.2 },
          L2: { material: 'No edge band', thickness: 0 },
          W1: { material: 'White edge', thickness: 0.5 },
          W2: { material: 'No edge band', thickness: 0 },
        },
      },
    });
    expect(rows.find(({ code }) => code === 'WR-LV')).toMatchObject({
      length: 2099.5,
      width: 448.8,
      edgeBanding: {
        L1: { material: 'Front oak edge', thickness: 1.2, dimension: 2099.5 },
        L2: { material: 'No edge band' },
        W1: { material: 'White edge', thickness: 0.5, dimension: 448.8 },
        W2: { material: 'No edge band' },
      },
    });
  });

  it('places a groove from the selected face origin and direction for one exact panel', () => {
    const wardrobe = CUTLIST_ITEMS.find(({ key }) => key === 'wardrobe')!;
    const dimensions = { ...wardrobe.defaults, depth: 450 };
    const rows = cutlistPanels(wardrobe, dimensions, 1, {
      includeMachining: true,
      panelGrooveRules: {
        'wardrobe:WR-LV': {
          enabled: true,
          surface: 'B',
          direction: 'Y',
          position: 100,
          startOffset: 50,
          endOffset: 60,
          grooveWidth: 4,
          depth: 8,
        },
      },
    });
    const panel = rows.find(({ code }) => code === 'WR-LV')!;
    const groove = panel.machining.find(
      (operation) => operation.type === 'groove',
    )!;
    expect(groove).toMatchObject({
      surface: 'B',
      face: 'outside',
      grooveAxis: 'Y',
      x: 100,
      y: 50,
      length: 340,
      grooveWidth: 4,
      depth: 8,
    });
  });

  it('applies an exact panel deduction before a family rule and uses the panel stock thickness', () => {
    const wardrobe = CUTLIST_ITEMS.find(({ key }) => key === 'wardrobe')!;
    const rows = cutlistPanels(wardrobe, wardrobe.defaults, 1, {
      backPanelThickness: 9,
      panelClearanceRules: {
        'wardrobe:WR-SH-*': [
          { name: 'Family', L: 2, W: 3.5, Lply: 0, Wply: 0 },
        ],
        'wardrobe:WR-SH-2': [
          { name: 'Specific', L: 1, W: 10, Lply: 0, Wply: 0 },
        ],
        'wardrobe:WR-BP': [{ name: 'Back', L: 0, W: 0, Lply: 1, Wply: 0 }],
      },
    });
    expect(rows.find(({ code }) => code === 'WR-SH-1')).toMatchObject({
      length: 2078,
      width: 593.5,
    });
    expect(rows.find(({ code }) => code === 'WR-SH-2')).toMatchObject({
      length: 2079,
      width: 587,
    });
    expect(rows.find(({ code }) => code === 'WR-BP')).toMatchObject({
      length: 2091,
      thickness: 9,
    });
  });

  it('generates configurable shelf, drawer and vertical-support logic', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const options = {
      fullFixedShelfCount: 2,
      fullLooseShelfCount: 1,
      halfFixedShelfCount: 1,
      shelfVerticalHeights: [900, 1200],
      fullDrawerCount: 1,
      drawerHeight: 200,
      skirtingHeight: 100,
      skirtingType: 'front' as const,
      fillerQuantity: 2,
      fillerHeight: 2100,
      fillerWidth: 75,
    };
    const shelves = cutlistShelfPanels(item, item.defaults, 1, options);
    const drawers = cutlistDrawerPanels(item, item.defaults, 1, options);
    expect(
      shelves.filter((row) => row.panel === 'Full fixed shelf'),
    ).toHaveLength(2);
    expect(
      shelves.filter((row) => row.panel === 'Half shelf vertical support'),
    ).toHaveLength(2);
    expect(drawers.map((row) => row.panel)).toContain('Drawer fascia');
    expect(drawers).toHaveLength(5);
  });

  it('generates skirting panels for the selected sides and length', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const panels = cutlistAccessoryPanels(
      item,
      { width: 1200, height: 2100, depth: 600 },
      1,
      { skirtingHeight: 100, skirtingType: 'front_both' },
    );
    expect(panels.map((row) => row.code)).toEqual([
      'WARDROBE-SKIRT-F',
      'WARDROBE-SKIRT-L',
      'WARDROBE-SKIRT-R',
    ]);
    expect(panels.map((row) => [row.length, row.width])).toEqual([
      [1200, 100],
      [600, 100],
      [600, 100],
    ]);

    const customLength = cutlistAccessoryPanels(
      item,
      { width: 1200, height: 2100, depth: 600 },
      1,
      { skirtingHeight: 100, skirtingLength: 900, skirtingType: 'front' },
    );
    expect(customLength).toHaveLength(1);
    expect(customLength[0]!.length).toBe(900);
  });

  it('generates type-specific filler panels with factory finish', () => {
    const item = CUTLIST_ITEMS.find((entry) => entry.key === 'wardrobe')!;
    const sideFillers = cutlistAccessoryPanels(
      item,
      { width: 1200, height: 2100, depth: 600 },
      1,
      {
        fillerType: 'left',
        fillerHeight: 2100,
        fillerWidth: 75,
        fillerQuantity: 1,
        outerLaminate: 'Walnut laminate',
        matchLaminateSides: false,
      },
    );
    expect(sideFillers[0]).toMatchObject({
      code: 'WARDROBE-FILL-LEFT-1',
      panel: 'Left filler',
      length: 2100,
      width: 75,
      innerLaminate: 'Walnut laminate',
      outerLaminate: 'Walnut laminate',
    });

    const topFillers = cutlistAccessoryPanels(
      item,
      { width: 1200, height: 2100, depth: 600 },
      1,
      { fillerType: 'top', fillerHeight: 120, fillerQuantity: 1 },
    );
    expect(topFillers[0]).toMatchObject({
      code: 'WARDROBE-FILL-TOP-1',
      length: 120,
      width: 1200,
    });
  });
});
