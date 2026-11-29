export type CutlistItemKey =
  | 'wardrobe'
  | 'kitchen_base'
  | 'kitchen_platform'
  | 'kitchen_overhead'
  | 'kitchen_loft'
  | 'loft'
  | 'individual'
  | 'crockery'
  | 'overhead'
  | 'tall_unit'
  | 'shoe_unit'
  | 'tv_unit'
  | 'pooja_unit'
  | 'study_unit';

export type CutlistItem = {
  key: CutlistItemKey;
  label: string;
  defaults: { width: number; height: number; depth: number };
};

export type CutlistPanel = {
  id: string;
  item: string;
  panel: string;
  code: string;
  length: number;
  width: number;
  quantity: number;
  material: string;
  thickness: number;
  edge: string;
  grain: 'length' | 'width' | 'free' | 'none';
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: 'pre-cut' | 'post-cut';
  matchLaminateSides: boolean;
  backingThickness: number;
  construction: 'box' | 'frame';
  hardware: string;
  finish: string;
  doorCount: number;
  hardwareItems: HardwareInstruction[];
  machining: MachiningOperation[];
};

export type CutlistBuildOptions = {
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: 'pre-cut' | 'post-cut';
  matchLaminateSides: boolean;
  plyThickness: number;
  backingThickness: number;
  doorCount: number;
  drawerCount: number;
  construction: 'box' | 'frame';
  grain: 'length' | 'width' | 'free';
  edgeBandThickness: number;
  hardware: string;
  finish: string;
  deductions: CutlistDeductions;
  laminateLibrary: string[];
  globalGrain: boolean;
  panelGrainRules: Record<string, CutlistGrainRule>;
  panelClearanceRules: Record<string, PanelClearanceRule[]>;
  trimAllowance: number;
  sawKerf: number;
};

export type CutlistGrainRule = 'any' | 'length' | 'width' | 'free';

export type PanelClearanceRule = {
  name: string;
  L: number;
  W: number;
  Lply: number;
  Wply: number;
};

export type CutlistDeductions = {
  shutterClearance: number;
  carcassWidthDeduction: number;
  carcassDepthDeduction: number;
  drawerChannelDeduction: number;
  drawerDepthDeduction: number;
  drawerHeightDeduction: number;
  drawerBottomDeduction: number;
};

export const DEFAULT_CUTLIST_DEDUCTIONS: CutlistDeductions = {
  shutterClearance: 20,
  carcassWidthDeduction: 36,
  carcassDepthDeduction: 40,
  drawerChannelDeduction: 25,
  drawerDepthDeduction: 50,
  drawerHeightDeduction: 100,
  drawerBottomDeduction: 20,
};

export const DEFAULT_CUTLIST_OPTIONS: CutlistBuildOptions = {
  innerLaminate: 'White 280 laminate',
  innerLaminateThickness: 0.8,
  outerLaminate: 'White 280 laminate',
  outerLaminateThickness: 0.8,
  laminateApplication: 'pre-cut',
  matchLaminateSides: true,
  plyThickness: 18,
  backingThickness: 6,
  doorCount: 2,
  drawerCount: 0,
  construction: 'box',
  grain: 'length',
  edgeBandThickness: 0.8,
  hardware: 'Standard hardware',
  finish: 'Laminate',
  deductions: DEFAULT_CUTLIST_DEDUCTIONS,
  laminateLibrary: [
    'White 280 laminate',
    'Grey laminate',
    'Oak laminate',
    'Walnut laminate',
    'Acrylic white',
    'PU paint',
    'None / paint grade',
  ],
  globalGrain: true,
  panelGrainRules: {},
  panelClearanceRules: {},
  trimAllowance: 10,
  sawKerf: 3,
};

export const CUTLIST_ITEMS: readonly CutlistItem[] = [
  {
    key: 'wardrobe',
    label: 'Wardrobe',
    defaults: { width: 1200, height: 2100, depth: 600 },
  },
  {
    key: 'kitchen_base',
    label: 'Kitchen Base Cabinet',
    defaults: { width: 900, height: 720, depth: 560 },
  },
  {
    key: 'kitchen_overhead',
    label: 'Kitchen Overhead Cabinet',
    defaults: { width: 900, height: 720, depth: 350 },
  },
  {
    key: 'kitchen_platform',
    label: 'Kitchen Platform Base',
    defaults: { width: 2400, height: 720, depth: 560 },
  },
  {
    key: 'kitchen_loft',
    label: 'Kitchen Loft',
    defaults: { width: 900, height: 600, depth: 560 },
  },
  {
    key: 'loft',
    label: 'Loft Storage',
    defaults: { width: 1200, height: 600, depth: 600 },
  },
  {
    key: 'individual',
    label: 'Individual Storage Unit',
    defaults: { width: 600, height: 2100, depth: 600 },
  },
  {
    key: 'crockery',
    label: 'Crockery Unit',
    defaults: { width: 900, height: 2100, depth: 450 },
  },
  {
    key: 'overhead',
    label: 'Overhead Cabinet',
    defaults: { width: 1200, height: 720, depth: 350 },
  },
  {
    key: 'tall_unit',
    label: 'Tall Unit / Pantry',
    defaults: { width: 600, height: 2100, depth: 600 },
  },
  {
    key: 'shoe_unit',
    label: 'Shoe Unit',
    defaults: { width: 900, height: 1200, depth: 350 },
  },
  {
    key: 'tv_unit',
    label: 'TV Unit',
    defaults: { width: 1800, height: 1200, depth: 350 },
  },
  {
    key: 'pooja_unit',
    label: 'Pooja Unit',
    defaults: { width: 900, height: 2100, depth: 450 },
  },
  {
    key: 'study_unit',
    label: 'Study / Work Unit',
    defaults: { width: 1200, height: 2100, depth: 600 },
  },
];

export function resolveCutlistOptions(
  buildOptions: Partial<CutlistBuildOptions> = {},
): CutlistBuildOptions {
  const options = {
    ...DEFAULT_CUTLIST_OPTIONS,
    ...buildOptions,
    deductions: {
      ...DEFAULT_CUTLIST_DEDUCTIONS,
      ...buildOptions.deductions,
    },
    laminateLibrary: Array.from(
      new Set([
        ...DEFAULT_CUTLIST_OPTIONS.laminateLibrary,
        ...(buildOptions.laminateLibrary ?? []),
      ]),
    ),
    panelGrainRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelGrainRules,
      ...buildOptions.panelGrainRules,
    },
    panelClearanceRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelClearanceRules,
      ...buildOptions.panelClearanceRules,
    },
  };
  return options.matchLaminateSides
    ? {
        ...options,
        outerLaminate: options.innerLaminate,
        outerLaminateThickness: options.innerLaminateThickness,
      }
    : options;
}

function panelRuleKey(itemKey: CutlistItemKey, code: string) {
  return `${itemKey}:${code}`;
}

function applyPanelClearance(
  itemKey: CutlistItemKey,
  code: string,
  length: number,
  width: number,
  options: CutlistBuildOptions,
) {
  const rules = options.panelClearanceRules[panelRuleKey(itemKey, code)] ?? [];
  return rules.reduce(
    (size, rule) => ({
      length: Math.max(0, size.length - rule.L - rule.Lply * options.plyThickness),
      width: Math.max(0, size.width - rule.W - rule.Wply * options.plyThickness),
    }),
    { length, width },
  );
}

function resolvePanelGrain(
  itemKey: CutlistItemKey,
  code: string,
  options: CutlistBuildOptions,
): CutlistPanel['grain'] {
  if (!options.globalGrain) return 'free';
  const rule = options.panelGrainRules[panelRuleKey(itemKey, code)];
  if (rule === 'any' || !rule) return options.grain;
  return rule;
}

export function createCutlistPanel(
  item: CutlistItem,
  name: string,
  code: string,
  length: number,
  panelWidth: number,
  quantity: number,
  cabinetCount: number,
  buildOptions: Partial<CutlistBuildOptions> = {},
  edge = '0.8 mm edge band',
  grain?: CutlistPanel['grain'],
): CutlistPanel {
  const options = resolveCutlistOptions(buildOptions);
  const cleared = applyPanelClearance(
    item.key,
    code,
    Math.max(0, Math.round(length)),
    Math.max(0, Math.round(panelWidth)),
    options,
  );
  const normalizedLength = cleared.length;
  const normalizedWidth = cleared.width;
  const manufacturing = manufacturingForPanel(
    item.key,
    name,
    normalizedLength,
    normalizedWidth,
    options,
  );
  return {
    id: `${code}-${crypto.randomUUID()}`,
    item: item.label,
    panel: name,
    code,
    length: normalizedLength,
    width: normalizedWidth,
    quantity: Math.max(0, Math.round(quantity * Math.max(1, cabinetCount))),
    material:
      name === 'Back panel'
        ? `${options.backingThickness} mm backing panel`
        : `${options.plyThickness} mm plywood`,
    thickness:
      name === 'Back panel' ? options.backingThickness : options.plyThickness,
    edge:
      edge === '0.8 mm edge band'
        ? `${options.edgeBandThickness} mm edge band`
        : edge,
    grain:
      name === 'Back panel'
        ? 'none'
        : grain ?? resolvePanelGrain(item.key, code, options),
    innerLaminate: options.innerLaminate,
    innerLaminateThickness: options.innerLaminateThickness,
    outerLaminate: options.outerLaminate,
    outerLaminateThickness: options.outerLaminateThickness,
    laminateApplication: options.laminateApplication,
    matchLaminateSides: options.matchLaminateSides,
    backingThickness: options.backingThickness,
    construction: options.construction,
    hardware: options.hardware,
    finish: options.finish,
    doorCount: options.doorCount,
    hardwareItems: manufacturing.hardwareItems,
    machining: manufacturing.machining,
  };
}

export function cutlistDrawerPanels(
  item: CutlistItem,
  dimensions: { width: number; height: number; depth: number },
  cabinetCount: number,
  buildOptions: Partial<CutlistBuildOptions> = {},
): CutlistPanel[] {
  const options = resolveCutlistOptions(buildOptions);
  const count = Math.max(1, Math.round(cabinetCount));
  const width = Math.max(0, dimensions.width);
  const depth = Math.max(0, dimensions.depth);
  const drawerHeight = Math.max(50, options.deductions.drawerHeightDeduction);
  const drawerWidth = Math.max(
    50,
    width - options.deductions.drawerChannelDeduction,
  );
  const drawerDepth = Math.max(
    50,
    depth - options.deductions.drawerDepthDeduction,
  );
  const rows: CutlistPanel[] = [];
  for (let index = 0; index < options.drawerCount; index += 1) {
    const number = index + 1;
    rows.push(
      createCutlistPanel(
        item,
        `Drawer ${number} front`,
        `${item.key.toUpperCase()}-DR${number}-FRONT`,
        drawerHeight,
        drawerWidth,
        1,
        count,
        options,
      ),
      createCutlistPanel(
        item,
        `Drawer ${number} side`,
        `${item.key.toUpperCase()}-DR${number}-SIDE`,
        drawerDepth,
        Math.max(50, drawerHeight - options.deductions.drawerBottomDeduction),
        2,
        count,
        options,
      ),
      createCutlistPanel(
        item,
        `Drawer ${number} back`,
        `${item.key.toUpperCase()}-DR${number}-BACK`,
        drawerWidth,
        Math.max(50, drawerHeight - options.deductions.drawerBottomDeduction),
        1,
        count,
        options,
      ),
      createCutlistPanel(
        item,
        `Drawer ${number} bottom`,
        `${item.key.toUpperCase()}-DR${number}-BOTTOM`,
        drawerWidth,
        drawerDepth,
        1,
        count,
        options,
      ),
    );
  }
  return rows;
}

export function cutlistPanels(
  item: CutlistItem,
  dimensions: { width: number; height: number; depth: number },
  cabinetCount: number,
  buildOptions: Partial<CutlistBuildOptions> = {},
): CutlistPanel[] {
  const width = Math.max(0, dimensions.width);
  const height = Math.max(0, dimensions.height);
  const depth = Math.max(0, dimensions.depth);
  const count = Math.max(1, Math.round(cabinetCount));
  const options = resolveCutlistOptions(buildOptions);
  const deductions = options.deductions;
  const panel = (
    name: string,
    code: string,
    length: number,
    panelWidth: number,
    quantity: number,
    edge = '0.8 mm edge band',
    grain: CutlistPanel['grain'] = options.grain,
  ): CutlistPanel => {
    const cleared = applyPanelClearance(
      item.key,
      code,
      Math.max(0, Math.round(length)),
      Math.max(0, Math.round(panelWidth)),
      options,
    );
    const normalizedLength = cleared.length;
    const normalizedWidth = cleared.width;
    const manufacturing = manufacturingForPanel(
      item.key,
      name,
      normalizedLength,
      normalizedWidth,
      options,
    );
    return {
      id: `${code}-${crypto.randomUUID()}`,
      item: item.label,
      panel: name,
      code,
      length: normalizedLength,
      width: normalizedWidth,
      quantity: Math.max(
        0,
        Math.round(
          (name.toLowerCase().includes('shutter')
            ? options.doorCount
            : quantity) * count,
        ),
      ),
      material:
        name === 'Back panel'
          ? `${options.backingThickness} mm backing panel`
          : `${options.plyThickness} mm plywood`,
      thickness:
        name === 'Back panel' ? options.backingThickness : options.plyThickness,
      edge:
        edge === '0.8 mm edge band'
          ? `${options.edgeBandThickness} mm edge band`
          : edge,
      grain:
        name === 'Back panel'
          ? 'none'
          : grain ?? resolvePanelGrain(item.key, code, options),
      innerLaminate: options.innerLaminate,
      innerLaminateThickness: options.innerLaminateThickness,
      outerLaminate: options.outerLaminate,
      outerLaminateThickness: options.outerLaminateThickness,
      laminateApplication: options.laminateApplication,
      matchLaminateSides: options.matchLaminateSides,
      backingThickness: options.backingThickness,
      construction: options.construction,
      hardware: options.hardware,
      finish: options.finish,
      doorCount: options.doorCount,
      hardwareItems: manufacturing.hardwareItems,
      machining: manufacturing.machining,
    };
  };
  if (item.key === 'kitchen_base') {
    return [
      panel('Side panel', 'KB-SIDE', height, depth, 2),
      panel('Shutter', 'KB-SHUTTER', height - deductions.shutterClearance, width / 2 - 3, 2),
      panel('Bottom', 'KB-BOTTOM', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 1),
      panel('Shelf', 'KB-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 1),
    ];
  }
  if (item.key === 'kitchen_overhead' || item.key === 'overhead') {
    const prefix = item.key === 'kitchen_overhead' ? 'KO' : 'OH';
    return [
      panel('Side panel', `${prefix}-SIDE`, height, depth, 2),
      panel('Top / bottom', `${prefix}-TOP`, width, depth, 2),
      panel('Shelf', `${prefix}-SHELF`, width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 1),
      panel('Shutter', `${prefix}-SHUTTER`, height - deductions.shutterClearance, width / 2 - 3, 2),
    ];
  }
  if (item.key === 'kitchen_platform') {
    return [
      panel('Platform side panel', 'KP-SIDE', height, depth, 2),
      panel('Platform bottom', 'KP-BOTTOM', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 1),
      panel('Platform divider', 'KP-DIVIDER', height - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 2),
      panel('Service shutter', 'KP-SHUTTER', height - deductions.shutterClearance, width / 3 - 3, 3),
    ];
  }
  if (item.key === 'kitchen_loft' || item.key === 'loft') {
    const prefix = item.key === 'kitchen_loft' ? 'KL' : 'LF';
    return [
      panel('Side panel', `${prefix}-SIDE`, height, depth, 2),
      panel('Top / bottom', `${prefix}-TOP`, width, depth, 2),
      panel('Shutter', `${prefix}-SHUTTER`, height - deductions.shutterClearance, width / 2 - 3, 2),
    ];
  }
  if (item.key === 'individual') {
    return [
      panel('Side panel', 'IND-SIDE', height, depth, 2),
      panel('Top / bottom', 'IND-TOP', width, depth, 2),
      panel('Shelf', 'IND-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 3),
      panel('Shutter', 'IND-SHUTTER', height - deductions.shutterClearance, width - 6, 1),
    ];
  }
  if (item.key === 'crockery') {
    return [
      panel('Side panel', 'CR-SIDE', height, depth, 2),
      panel('Top / bottom', 'CR-TOP', width, depth, 2),
      panel('Shelf', 'CR-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 4),
      panel(
        'Shutter',
        'CR-SHUTTER',
        height / 2 - 20,
        width / 2 - 3,
        4,
        '0.8 mm edge band',
        'length',
      ),
      panel(
        'Glass shelf',
        'CR-GLASS',
        width - 50,
        depth - 60,
        3,
        'Polished edge',
        'none',
      ),
    ];
  }
  if (item.key === 'tall_unit') {
    return [
      panel('Side panel', 'TU-SIDE', height, depth, 2),
      panel('Top / bottom', 'TU-TOP', width, depth, 2),
      panel('Shelf', 'TU-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 5),
      panel('Shutter', 'TU-SHUTTER', height / 2 - 20, width - 6, 2),
    ];
  }
  if (item.key === 'shoe_unit') {
    return [
      panel('Side panel', 'SH-SIDE', height, depth, 2),
      panel('Top / bottom', 'SH-TOP', width, depth, 2),
      panel('Shelf', 'SH-SHELF', width - 36, depth - 40, 5),
      panel('Shutter', 'SH-SHUTTER', height - deductions.shutterClearance, width / 2 - 3, 2),
    ];
  }
  if (item.key === 'tv_unit') {
    return [
      panel('Side panel', 'TV-SIDE', height, depth, 2),
      panel('Top / bottom', 'TV-TOP', width, depth, 2),
      panel('Shelf', 'TV-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 1),
      panel('Back panel', 'TV-BACK', height, width, 1, 'No edge band', 'none'),
      panel('Drawer front', 'TV-DRAWER', 180, width / 2 - 3, 2),
    ];
  }
  if (item.key === 'pooja_unit') {
    return [
      panel('Side panel', 'PJ-SIDE', height, depth, 2),
      panel('Top / bottom', 'PJ-TOP', width, depth, 2),
      panel('Shelf', 'PJ-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 3),
      panel('Shutter', 'PJ-SHUTTER', height / 2 - 20, width / 2 - 3, 2),
    ];
  }
  if (item.key === 'study_unit') {
    return [
      panel('Side panel', 'ST-SIDE', height, depth, 2),
      panel('Top / bottom', 'ST-TOP', width, depth, 2),
      panel('Shelf', 'ST-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 3),
      panel('Shutter', 'ST-SHUTTER', height / 2 - 20, width / 2 - 3, 2),
    ];
  }
  return [
    panel('Side panel', 'WR-SIDE', height, depth, 2),
    panel('Top / bottom', 'WR-TOP', width, depth, 2),
    panel('Shelf', 'WR-SHELF', width - deductions.carcassWidthDeduction, depth - deductions.carcassDepthDeduction, 4),
    panel('Shutter', 'WR-SHUTTER', height - deductions.shutterClearance, width / 2 - 3, 2),
  ];
}
import {
  manufacturingForPanel,
  type HardwareInstruction,
  type MachiningOperation,
} from './manufacturing-rules';

