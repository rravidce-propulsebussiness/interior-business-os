import type { OperationField } from '@business-os/core/operations-command';
import {
  CUTLIST_ITEMS,
  DEFAULT_CUTLIST_OPTIONS,
  DEFAULT_CUTLIST_DEDUCTIONS,
  resolveCutlistOptions,
  type CutlistBuildOptions,
  type PanelClearanceRule,
  type PanelHoleRule,
  type PanelEdgeBandRule,
} from '@business-os/cutlist-engine';
import type { WorkspaceData } from '../data/workspace-types';

const measurements = [
  ['backPanelThickness', 'Back panel thickness (mm)', 1, 50],
  ['edgeBandThickness', 'Default edge band (mm)', 0, 10],
  ['drawerRunnerClearance', 'Drawer runner clearance (mm)', 0, 200],
  ['drawerWidthClearance', 'Drawer width clearance (mm)', 0, 200],
  ['drawerBottomThickness', 'Drawer bottom thickness (mm)', 1, 50],
  ['drawerHeight', 'Drawer height (mm)', 1, 1000],
  ['grooveDepth', 'Groove depth (mm)', 0, 50],
  ['grooveWidth', 'Groove width (mm)', 0, 50],
  ['grooveOffset', 'Groove offset (mm)', 0, 500],
  ['minifixCamDiameter', 'Minifix cam diameter (mm)', 1, 50],
  ['minifixCamDepth', 'Minifix cam depth (mm)', 1, 50],
  ['minifixCamEndOffset', 'Minifix from length end (mm)', 0, 500],
  ['minifixCamSideOffset', 'Minifix from width edge (mm)', 0, 500],
  ['minifixConnectorDiameter', 'Minifix connector diameter (mm)', 1, 50],
  ['minifixConnectorDepth', 'Minifix connector depth (mm)', 1, 100],
  ['dowelDiameter', 'Wood dowel diameter (mm)', 1, 50],
  ['dowelDepth', 'Wood dowel depth (mm)', 1, 100],
  ['dowelEndOffset', 'Wood dowel end offset (mm)', 0, 500],
  ['hingeCupDiameter', 'Hinge cup diameter (mm)', 1, 100],
  ['hingeCupDepth', 'Hinge cup depth (mm)', 1, 50],
  ['holeEdgeOffset', 'Hole edge offset (mm)', 0, 500],
  ['system32Pitch', 'System hole pitch (mm)', 1, 100],
  ['skirtingHeight', 'Skirting height (mm)', 0, 1000],
  ['fillerWidth', 'Filler width (mm)', 0, 1000],
  ['fillerHeight', 'Filler height (mm)', 0, 6000],
] as const;
const counts = [
  ['fullFixedShelfCount', 'Full fixed shelves'],
  ['fullLooseShelfCount', 'Full loose shelves'],
  ['halfFixedShelfCount', 'Half fixed shelves'],
  ['halfLooseShelfCount', 'Half loose shelves'],
  ['fullDrawerCount', 'Full drawers'],
  ['halfDrawerCount', 'Half drawers'],
  ['centerVerticalCount', 'Centre vertical panels'],
  ['fillerQuantity', 'Filler quantity'],
] as const;
const numeric = (key: string, label: string): OperationField => ({
  key,
  label,
  type: 'decimal',
});
const text = (key: string, label: string): OperationField => ({ key, label });
const select = (
  key: string,
  label: string,
  options: readonly string[],
): OperationField => ({ key, label, options });
const boolean = (key: string, label: string): OperationField => ({
  key,
  label,
  type: 'boolean',
});
export const manufacturingSections: readonly {
  title: string;
  fields: OperationField[];
}[] = [
  {
    title: 'Boards, fittings and construction',
    fields: [
      text('carcassMaterial', 'Carcass board material'),
      text('backingMaterial', 'Back panel material'),
      text('edgeBandingMaterial', 'Default edge-band material'),
      select('panelFitMode', 'Minifix / panel fitting', [
        'inner-to-inner',
        'outer-to-outer',
      ]),
      select('grain', 'Grain', ['length', 'width', 'free']),
      select('construction', 'Construction', ['box', 'frame']),
      select('edgeBandingPreset', 'Default edge-band sides', [
        'all',
        'lengths',
        'widths',
        'none',
      ]),
      boolean(
        'edgeBandThicknessAffectsCutSize',
        'Deduct edge band from generated cut sizes',
      ),
      boolean('includeMachining', 'Generate machining instructions'),
      select('groovePreset', 'Back groove preset', [
        'none',
        'groove',
        'groove-2side',
        'half-groove',
        'groove-side',
      ]),
      select('skirtingType', 'Skirting', [
        'none',
        'front',
        'front_side',
        'front_both',
      ]),
      select('fillerType', 'Filler position', [
        'left',
        'right',
        'top',
        'center',
      ]),
    ],
  },
  {
    title: 'Dimensions and machining',
    fields: measurements.map(([key, label]) => numeric(key, label)),
  },
  {
    title: 'Internal layout',
    fields: counts.map(([key, label]) => ({
      key,
      label,
      type: 'integer' as const,
    })),
  },
  {
    title: 'Default deductions',
    fields: Object.keys(DEFAULT_CUTLIST_DEDUCTIONS).map((key) =>
      numeric(
        `deduction_${key}`,
        `${key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())} (mm)`,
      ),
    ),
  },
  {
    title: 'Rules for individual panels',
    fields: [
      {
        key: 'rules',
        label: 'Panel rules',
        children: [
          select(
            'item',
            'Product',
            CUTLIST_ITEMS.map((item) => item.key),
          ),
          text('code', 'Panel code or prefix (example WR-SH-*)'),
          select('grain', 'Panel grain override', [
            'inherit',
            'length',
            'width',
            'free',
          ]),
          ...(['L1', 'L2', 'W1', 'W2'] as const).flatMap((side) => [
            text(`${side}Material`, `${side} material override`),
            numeric(`${side}Thickness`, `${side} thickness override (mm)`),
          ]),
          {
            key: 'clearances',
            label: 'Clearance rules',
            children: [
              text('name', 'Rule name'),
              numeric('L', 'Length deduction (mm)'),
              numeric('W', 'Width deduction (mm)'),
              numeric('Lply', 'Length plywood multiplier'),
              numeric('Wply', 'Width plywood multiplier'),
              numeric('Ledge', 'Length edge-band multiplier'),
              numeric('Wedge', 'Width edge-band multiplier'),
            ],
          },
          boolean('overrideGroove', 'Override the groove for this panel'),
          boolean('grooveEnabled', 'Enable this groove'),
          select('grooveSurface', 'Groove face', ['A', 'B']),
          select('grooveDirection', 'Groove runs along', ['X', 'Y']),
          numeric('groovePosition', 'Groove distance from edge (mm)'),
          numeric('grooveStart', 'Groove start offset (mm)'),
          numeric('grooveEnd', 'Groove end offset (mm)'),
          numeric('grooveWidth', 'Panel groove width (mm)'),
          numeric('grooveDepth', 'Panel groove depth (mm)'),
          boolean('overrideHoles', 'Override the hole pattern for this panel'),
          {
            key: 'holes',
            label: 'Hole patterns',
            children: [
              select('fitting', 'Fitting', [
                'screw',
                'dowel',
                'minifix',
                'hinge',
                'shelf_pin',
                'other',
              ]),
              numeric('quantity', 'Number of holes'),
              select('edge', 'Reference edge', [
                'top',
                'bottom',
                'left',
                'right',
              ]),
              select('surface', 'Hole face', ['A', 'B']),
              numeric('startOffset', 'Start offset (mm)'),
              numeric('spacing', 'Hole spacing (mm)'),
              numeric('offsetFromEdge', 'Distance from edge (mm)'),
              numeric('diameter', 'Hole diameter (mm)'),
              numeric('depth', 'Hole depth (mm)'),
            ],
          },
        ],
      },
    ],
  },
];

export const manufacturingDefaults: WorkspaceData = {
  ...Object.fromEntries(
    measurements.map(([key]) => [key, String(DEFAULT_CUTLIST_OPTIONS[key])]),
  ),
  ...Object.fromEntries(
    counts.map(([key]) => [key, String(DEFAULT_CUTLIST_OPTIONS[key])]),
  ),
  ...Object.fromEntries(
    Object.entries(DEFAULT_CUTLIST_DEDUCTIONS).map(([key, value]) => [
      `deduction_${key}`,
      String(value),
    ]),
  ),
  carcassMaterial: DEFAULT_CUTLIST_OPTIONS.carcassMaterial,
  backingMaterial: DEFAULT_CUTLIST_OPTIONS.backingMaterial,
  edgeBandingMaterial: DEFAULT_CUTLIST_OPTIONS.edgeBandingMaterial,
  panelFitMode: DEFAULT_CUTLIST_OPTIONS.panelFitMode,
  grain: DEFAULT_CUTLIST_OPTIONS.grain,
  construction: DEFAULT_CUTLIST_OPTIONS.construction,
  edgeBandingPreset: DEFAULT_CUTLIST_OPTIONS.edgeBandingPreset,
  edgeBandThicknessAffectsCutSize:
    DEFAULT_CUTLIST_OPTIONS.edgeBandThicknessAffectsCutSize,
  includeMachining: DEFAULT_CUTLIST_OPTIONS.includeMachining,
  groovePreset: DEFAULT_CUTLIST_OPTIONS.groovePreset,
  skirtingType: DEFAULT_CUTLIST_OPTIONS.skirtingType,
  fillerType: DEFAULT_CUTLIST_OPTIONS.fillerType,
  rules: [],
};

function number(
  value: unknown,
  label: string,
  min: number,
  max: number,
  integer = false,
): number {
  const result =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^-?\d+(?:\.\d{1,3})?$/.test(value)
        ? Number(value)
        : NaN;
  if (
    !Number.isFinite(result) ||
    result < min ||
    result > max ||
    (integer && !Number.isSafeInteger(result))
  )
    throw new Error(
      `${label} must be ${integer ? 'a whole number ' : ''}from ${min} to ${max}.`,
    );
  return result;
}
function choice<const T extends string>(
  value: unknown,
  choices: readonly T[],
  label: string,
): T {
  if (typeof value !== 'string' || !choices.includes(value as T))
    throw new Error(`Choose ${label}.`);
  return value as T;
}
function rows(value: unknown, max: number, label: string): WorkspaceData[] {
  if (
    !Array.isArray(value) ||
    value.length > max ||
    value.some((row) => !row || typeof row !== 'object' || Array.isArray(row))
  )
    throw new Error(`${label} must contain at most ${max} valid rows.`);
  return value as WorkspaceData[];
}
function label(value: unknown, name: string, required = true): string {
  if (
    typeof value !== 'string' ||
    value.length > 160 ||
    (required && !value.trim())
  )
    throw new Error(`Enter ${name} using at most 160 characters.`);
  return value;
}

/** Decode durable raw inputs once, then let the existing manufacturing engine apply every rule. */
export function manufacturingOptions(
  input: WorkspaceData,
): CutlistBuildOptions {
  const data = { ...manufacturingDefaults, ...input };
  const values = Object.fromEntries(
    measurements.map(([key, title, min, max]) => [
      key,
      number(data[key], title, min, max),
    ]),
  );
  Object.assign(
    values,
    Object.fromEntries(
      counts.map(([key, title]) => [
        key,
        number(data[key], title, 0, 100, true),
      ]),
    ),
  );
  const options = resolveCutlistOptions({
    ...values,
    carcassMaterial: label(data.carcassMaterial, 'carcass material'),
    backingMaterial: label(data.backingMaterial, 'back panel material'),
    edgeBandingMaterial: label(data.edgeBandingMaterial, 'edge-band material'),
    panelFitMode: choice(
      data.panelFitMode,
      ['inner-to-inner', 'outer-to-outer'],
      'panel fitting',
    ),
    grain: choice(data.grain, ['length', 'width', 'free'], 'grain'),
    construction: choice(data.construction, ['box', 'frame'], 'construction'),
    edgeBandingPreset: choice(
      data.edgeBandingPreset,
      ['all', 'lengths', 'widths', 'none'],
      'edge-band sides',
    ),
    groovePreset: choice(
      data.groovePreset,
      ['none', 'groove', 'groove-2side', 'half-groove', 'groove-side'],
      'groove preset',
    ),
    skirtingType: choice(
      data.skirtingType,
      ['none', 'front', 'front_side', 'front_both'],
      'skirting',
    ),
    fillerType: choice(
      data.fillerType,
      ['left', 'right', 'top', 'center'],
      'filler position',
    ),
    includeMachining: data.includeMachining === true,
    edgeBandThicknessAffectsCutSize:
      data.edgeBandThicknessAffectsCutSize === true,
    deductions: Object.fromEntries(
      Object.keys(DEFAULT_CUTLIST_DEDUCTIONS).map((key) => [
        key,
        number(data[`deduction_${key}`], key, 0, 1000),
      ]),
    ) as CutlistBuildOptions['deductions'],
    panelClearanceRules: {},
    panelHoleRules: {},
    panelGrooveRules: {},
    panelEdgeBandingRules: {},
    panelGrainRules: {},
  });
  const seen = new Set<string>();
  for (const rule of rows(data.rules, 100, 'Panel rules')) {
    const item = choice(
      rule.item,
      CUTLIST_ITEMS.map((item) => item.key),
      'a product for every panel rule',
    );
    const code = label(rule.code, 'panel code').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\*?$/.test(code) || code.length > 60)
      throw new Error(
        'Use an exact panel code or a prefix ending in *, such as WR-SH-*.',
      );
    const key = `${item}:${code}`;
    if (seen.has(key))
      throw new Error(`Combine the duplicate rules for ${key}.`);
    seen.add(key);
    const clearances = rows(rule.clearances ?? [], 50, 'Clearance rules');
    if (clearances.length)
      options.panelClearanceRules[key] = clearances.map(
        (entry): PanelClearanceRule => ({
          name: label(entry.name, 'clearance name'),
          L: number(entry.L || '0', 'Length deduction', -1000, 1000),
          W: number(entry.W || '0', 'Width deduction', -1000, 1000),
          Lply: number(entry.Lply || '0', 'Length plywood multiplier', -20, 20),
          Wply: number(entry.Wply || '0', 'Width plywood multiplier', -20, 20),
          Ledge: number(entry.Ledge || '0', 'Length edge multiplier', -20, 20),
          Wedge: number(entry.Wedge || '0', 'Width edge multiplier', -20, 20),
        }),
      );
    const holes = rows(rule.holes ?? [], 50, 'Hole patterns');
    if (holes.length || rule.overrideHoles === true)
      options.panelHoleRules[key] = holes.map((entry): PanelHoleRule => ({
        fitting: choice(
          entry.fitting,
          ['screw', 'dowel', 'minifix', 'hinge', 'shelf_pin', 'other'],
          'fitting',
        ),
        quantity: number(entry.quantity, 'Hole quantity', 1, 100, true),
        edge: choice(
          entry.edge,
          ['top', 'bottom', 'left', 'right'],
          'reference edge',
        ),
        surface: choice(entry.surface, ['A', 'B'], 'hole face'),
        startOffset: number(entry.startOffset, 'Hole start offset', 0, 6000),
        spacing: number(entry.spacing, 'Hole spacing', 0, 6000),
        offsetFromEdge: number(
          entry.offsetFromEdge,
          'Hole edge offset',
          0,
          2000,
        ),
        diameter: number(entry.diameter, 'Hole diameter', 0.1, 100),
        depth: number(entry.depth, 'Hole depth', 0.1, 100),
      }));
    if (rule.overrideGroove === true)
      options.panelGrooveRules[key] =
        rule.grooveEnabled === true
          ? {
              enabled: true,
              surface: choice(rule.grooveSurface, ['A', 'B'], 'groove face'),
              direction: choice(
                rule.grooveDirection,
                ['X', 'Y'],
                'groove direction',
              ),
              position: number(rule.groovePosition, 'Groove position', 0, 6000),
              startOffset: number(rule.grooveStart, 'Groove start', 0, 6000),
              endOffset: number(rule.grooveEnd, 'Groove end', 0, 6000),
              grooveWidth: number(rule.grooveWidth, 'Groove width', 0.1, 100),
              depth: number(rule.grooveDepth, 'Groove depth', 0.1, 100),
            }
          : {
              enabled: false,
              surface: 'A',
              direction: 'X',
              position: 0,
              startOffset: 0,
              endOffset: 0,
              grooveWidth: 0,
              depth: 0,
            };
    const edges: Partial<PanelEdgeBandRule> = {};
    for (const side of ['L1', 'L2', 'W1', 'W2'] as const) {
      const material = label(
        rule[`${side}Material`] ?? '',
        `${side} material`,
        false,
      );
      const raw = rule[`${side}Thickness`];
      if (material || (raw !== undefined && raw !== ''))
        edges[side] = {
          material,
          ...(raw !== undefined && raw !== ''
            ? { thickness: number(raw, `${side} edge thickness`, 0, 10) }
            : {}),
        };
    }
    if (Object.keys(edges).length)
      options.panelEdgeBandingRules[key] = edges as PanelEdgeBandRule;
    if (rule.grain && rule.grain !== 'inherit')
      options.panelGrainRules[key] = choice(
        rule.grain,
        ['length', 'width', 'free'],
        'panel grain',
      );
  }
  return options;
}
