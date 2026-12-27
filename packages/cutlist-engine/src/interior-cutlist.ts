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
  edgeBanding: EdgeBandingDetails;
  fitMode: PanelFitMode;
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
  machiningReviewed?: boolean;
};

export type PanelFitMode = 'inner-to-inner' | 'outer-to-outer';
export type EdgeBandSide = 'L1' | 'L2' | 'W1' | 'W2';
export type EdgeBandingDetails = Record<
  EdgeBandSide,
  { material: string; thickness: number; code: string; dimension: number }
>;
export type PanelEdgeBandRule = Record<
  EdgeBandSide,
  { material: string; thickness?: number }
>;
export type PanelGrooveRule = {
  enabled: boolean;
  surface: 'A' | 'B';
  direction: 'X' | 'Y';
  position: number;
  startOffset: number;
  endOffset: number;
  grooveWidth: number;
  depth: number;
};

export type PanelHoleRule = {
  fitting: 'screw' | 'dowel' | 'minifix' | 'hinge' | 'shelf_pin' | 'other';
  quantity: number;
  edge: 'top' | 'bottom' | 'left' | 'right';
  surface: 'A' | 'B';
  startOffset: number;
  spacing: number;
  offsetFromEdge: number;
  diameter: number;
  depth: number;
};

export type CutlistBuildOptions = {
  // Platform adapters can provide IDs without requiring a browser crypto global.
  // This callback is runtime-only and is never persisted with manufacturing settings.
  createPanelId?: () => string;
  unitVariant:
    | 'standard'
    | 'open'
    | 'single'
    | 'double'
    | 'top_extended'
    | 'lift'
    | 'frame'
    | 'drawer'
    | 'glass'
    | 'sink'
    | 'bottle_pullout'
    | 'tandem2'
    | 'tandem3'
    | 'corner';
  shelfPlanMode: 'standard' | 'manual';
  cornerLeftWidth: number;
  cornerRightWidth: number;
  cornerReturnDepth: number;
  cornerPostWidth: number;
  cornerShutterCount: number;
  shutterRowCount: number;
  topExtensionDepth: number;
  framePattaWidth: number;
  innerLaminate: string;
  innerLaminateThickness: number;
  outerLaminate: string;
  outerLaminateThickness: number;
  laminateApplication: 'pre-cut' | 'post-cut';
  matchLaminateSides: boolean;
  plyThickness: number;
  backingThickness: number;
  doorCount: number;
  doorStyle: 'hinged' | 'sliding';
  slidingDoorCount: 2 | 3;
  slidingDoorOverlap: number;
  slidingDoorHeightDeduction: number;
  drawerCount: number;
  fullDrawerCount: number;
  halfDrawerCount: number;
  drawerHeight: number;
  drawerRunnerClearance: number;
  drawerWidthClearance: number;
  drawerBottomThickness: number;
  fullFixedShelfCount: number;
  fullLooseShelfCount: number;
  halfFixedShelfCount: number;
  halfLooseShelfCount: number;
  shelfVerticalHeights: number[];
  backPanelThickness: number;
  skirtingHeight: number;
  skirtingLength: number;
  skirtingType: 'none' | 'front' | 'front_side' | 'front_both';
  fillerHeight: number;
  fillerWidth: number;
  fillerType: 'left' | 'right' | 'top' | 'center';
  fillerQuantity: number;
  centerVerticalCount: number;
  platformDividerCount: number;
  glassShelfCount: number;
  tieCount: number;
  tieHeight: number;
  drawerDummyCount: number;
  drawerDummyHeight: number;
  pattiCount: number;
  pattiLength: number;
  pattiHeight: number;
  slidingDummyCount: number;
  slidingDummyLength: number;
  slidingDummyWidth: number;
  shutterCount: number;
  shutterSide: 'none' | 'both' | 'left' | 'right';
  shutterLaminateIn: string;
  shutterLaminateOut: string;
  shutterLaminateThickness: number;
  shutterEdgeBandThickness: number;
  shutterEdgeBandThicknessOverride?: number;
  shutterEdgeBandMaterial: string;
  shutterFinishSeparate: boolean;
  construction: 'box' | 'frame';
  grain: 'length' | 'width' | 'free';
  edgeBandThickness: number;
  edgeBandingPreset: 'all' | 'lengths' | 'widths' | 'none';
  edgeBandingMaterial: string;
  panelFitMode: PanelFitMode;
  edgeBandingSideMaterials: Record<EdgeBandSide, string>;
  edgeBandThicknessAffectsCutSize: boolean;
  panelEdgeBandingRules: Record<string, PanelEdgeBandRule>;
  panelGrooveRules: Record<string, PanelGrooveRule>;
  panelHoleRules: Record<string, PanelHoleRule[]>;
  groovePreset:
    'none' | 'groove' | 'groove-2side' | 'half-groove' | 'groove-side';
  grooveDepth: number;
  grooveWidth: number;
  grooveOffset: number;
  minifixCamDiameter: number;
  minifixCamDepth: number;
  minifixCamEndOffset: number;
  minifixCamSideOffset: number;
  includeMachining: boolean;
  minifixConnectorDiameter: number;
  minifixConnectorDepth: number;
  dowelDiameter: number;
  dowelDepth: number;
  dowelEndOffset: number;
  hingeCupDiameter: number;
  hingeCupDepth: number;
  shelfPinDiameter: number;
  shelfPinDepth: number;
  holeEdgeOffset: number;
  system32Pitch: number;
  hardware: string;
  finish: string;
  carcassMaterial: string;
  backingMaterial: string;
  deductions: CutlistDeductions;
  laminateLibrary: string[];
  globalGrain: boolean;
  panelGrainRules: Record<string, CutlistGrainRule>;
  panelClearanceRules: Record<string, PanelClearanceRule[]>;
  trimAllowance: number;
  sawKerf: number;
  labelWidthMm: number;
  labelHeightMm: number;
};

export type CutlistGrainRule = 'any' | 'length' | 'width' | 'free';

export type PanelClearanceRule = {
  name: string;
  L: number;
  W: number;
  Lply: number;
  Wply: number;
  Ledge?: number;
  Wedge?: number;
};

export type CutlistDeductions = {
  shutterClearance: number;
  shutterWidthDeduction: number;
  carcassWidthDeduction: number;
  carcassDepthDeduction: number;
  drawerChannelDeduction: number;
  drawerDepthDeduction: number;
  drawerHeightDeduction: number;
  drawerBottomDeduction: number;
};

export const DEFAULT_CUTLIST_DEDUCTIONS: CutlistDeductions = {
  shutterClearance: 20,
  shutterWidthDeduction: 6,
  carcassWidthDeduction: 36,
  carcassDepthDeduction: 40,
  drawerChannelDeduction: 25,
  drawerDepthDeduction: 50,
  drawerHeightDeduction: 100,
  drawerBottomDeduction: 20,
};

export const DEFAULT_CUTLIST_OPTIONS: CutlistBuildOptions = {
  unitVariant: 'standard',
  shelfPlanMode: 'standard',
  cornerLeftWidth: 0,
  cornerRightWidth: 0,
  cornerReturnDepth: 0,
  cornerPostWidth: 75,
  cornerShutterCount: 2,
  shutterRowCount: 1,
  topExtensionDepth: 120,
  framePattaWidth: 100,
  innerLaminate: 'White 280 laminate',
  innerLaminateThickness: 0.8,
  outerLaminate: 'White 280 laminate',
  outerLaminateThickness: 0.8,
  laminateApplication: 'pre-cut',
  matchLaminateSides: true,
  plyThickness: 18,
  backingThickness: 6,
  doorCount: 2,
  doorStyle: 'hinged',
  slidingDoorCount: 2,
  slidingDoorOverlap: 16,
  slidingDoorHeightDeduction: 41,
  drawerCount: 0,
  fullDrawerCount: 0,
  halfDrawerCount: 0,
  drawerHeight: 200,
  drawerRunnerClearance: 50,
  drawerWidthClearance: 40,
  drawerBottomThickness: 9,
  fullFixedShelfCount: 0,
  fullLooseShelfCount: 0,
  halfFixedShelfCount: 0,
  halfLooseShelfCount: 0,
  shelfVerticalHeights: [],
  backPanelThickness: 6,
  skirtingHeight: 100,
  skirtingLength: 0,
  skirtingType: 'none',
  fillerHeight: 2100,
  fillerWidth: 75,
  fillerType: 'left',
  fillerQuantity: 0,
  centerVerticalCount: 0,
  platformDividerCount: 2,
  glassShelfCount: 3,
  tieCount: 0,
  tieHeight: 100,
  drawerDummyCount: 0,
  drawerDummyHeight: 50,
  pattiCount: 0,
  pattiLength: 0,
  pattiHeight: 100,
  slidingDummyCount: 0,
  slidingDummyLength: 0,
  slidingDummyWidth: 98,
  shutterCount: 0,
  shutterSide: 'none',
  shutterLaminateIn: 'White 280 laminate',
  shutterLaminateOut: 'White 280 laminate',
  shutterLaminateThickness: 0.8,
  shutterEdgeBandThickness: 2,
  shutterEdgeBandMaterial: 'shutter edge band',
  shutterFinishSeparate: false,
  construction: 'box',
  grain: 'length',
  edgeBandThickness: 0.8,
  edgeBandingPreset: 'all',
  edgeBandingMaterial: 'edge band',
  panelFitMode: 'inner-to-inner',
  edgeBandingSideMaterials: {
    L1: 'edge band',
    L2: 'edge band',
    W1: 'edge band',
    W2: 'edge band',
  },
  edgeBandThicknessAffectsCutSize: false,
  panelEdgeBandingRules: {},
  panelGrooveRules: {},
  panelHoleRules: {},
  groovePreset: 'none',
  grooveDepth: 8,
  grooveWidth: 4,
  grooveOffset: 9,
  minifixCamDiameter: 15,
  minifixCamDepth: 13,
  minifixCamEndOffset: 80,
  minifixCamSideOffset: 80,
  includeMachining: false,
  minifixConnectorDiameter: 5,
  minifixConnectorDepth: 12,
  dowelDiameter: 8,
  dowelDepth: 30,
  dowelEndOffset: 60,
  hingeCupDiameter: 35,
  hingeCupDepth: 11,
  shelfPinDiameter: 5,
  shelfPinDepth: 12,
  holeEdgeOffset: 37,
  system32Pitch: 32,
  hardware: 'Standard hardware',
  finish: 'Laminate',
  carcassMaterial: 'plywood',
  backingMaterial: 'backing panel',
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
  labelWidthMm: 62,
  labelHeightMm: 29,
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
      new Set(
        buildOptions.laminateLibrary ?? DEFAULT_CUTLIST_OPTIONS.laminateLibrary,
      ),
    ),
    panelGrainRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelGrainRules,
      ...buildOptions.panelGrainRules,
    },
    panelClearanceRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelClearanceRules,
      ...buildOptions.panelClearanceRules,
    },
    edgeBandingSideMaterials: {
      ...DEFAULT_CUTLIST_OPTIONS.edgeBandingSideMaterials,
      ...buildOptions.edgeBandingSideMaterials,
    },
    panelEdgeBandingRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelEdgeBandingRules,
      ...buildOptions.panelEdgeBandingRules,
    },
    panelGrooveRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelGrooveRules,
      ...buildOptions.panelGrooveRules,
    },
    panelHoleRules: {
      ...DEFAULT_CUTLIST_OPTIONS.panelHoleRules,
      ...buildOptions.panelHoleRules,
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

export type UnitFinish = Partial<
  Pick<
    CutlistBuildOptions,
    | 'innerLaminate'
    | 'outerLaminate'
    | 'shutterLaminateIn'
    | 'shutterLaminateOut'
    | 'edgeBandThickness'
    | 'shutterEdgeBandThickness'
  >
>;

export function withUnitFinish(
  options: CutlistBuildOptions,
  finish: UnitFinish,
  laminateShutters = true,
): CutlistBuildOptions {
  const { innerLaminate, outerLaminate, edgeBandThickness } = finish;
  const hasCarcassFinish =
    innerLaminate !== undefined || outerLaminate !== undefined;
  const hasShutterFinish =
    laminateShutters &&
    (finish.shutterLaminateIn !== undefined ||
      finish.shutterLaminateOut !== undefined);
  const next = {
    ...options,
    innerLaminate: innerLaminate ?? options.innerLaminate,
    outerLaminate: outerLaminate ?? options.outerLaminate,
    matchLaminateSides: !hasCarcassFinish && options.matchLaminateSides,
    edgeBandThickness: edgeBandThickness ?? options.edgeBandThickness,
    ...(laminateShutters && finish.shutterEdgeBandThickness !== undefined
      ? { shutterEdgeBandThicknessOverride: finish.shutterEdgeBandThickness }
      : {}),
    shutterFinishSeparate: hasShutterFinish || options.shutterFinishSeparate,
  };
  if (hasShutterFinish) {
    next.shutterLaminateIn =
      finish.shutterLaminateIn ??
      (options.shutterFinishSeparate
        ? options.shutterLaminateIn
        : next.innerLaminate);
    next.shutterLaminateOut =
      finish.shutterLaminateOut ??
      (options.shutterFinishSeparate
        ? options.shutterLaminateOut
        : next.outerLaminate);
  }
  return next;
}

function panelRuleKey(itemKey: CutlistItemKey, code: string) {
  return `${itemKey}:${code}`;
}

export function resolvePanelTemplateRule<T>(
  rules: Record<string, T>,
  itemKey: CutlistItemKey,
  code: string,
): T | undefined {
  const prefix = itemKey + ':';
  const exactKey = panelRuleKey(itemKey, code);
  if (Object.prototype.hasOwnProperty.call(rules, exactKey))
    return rules[exactKey];
  return Object.entries(rules)
    .filter(
      ([key]) =>
        key.startsWith(prefix) &&
        key.endsWith('*') &&
        (prefix + code).startsWith(key.slice(0, -1)),
    )
    .sort(([left], [right]) => right.length - left.length)[0]?.[1];
}

function applyPanelClearance(
  itemKey: CutlistItemKey,
  code: string,
  length: number,
  width: number,
  options: CutlistBuildOptions,
  thickness = options.plyThickness,
) {
  const rules =
    resolvePanelTemplateRule(options.panelClearanceRules, itemKey, code) ?? [];
  return rules.reduce(
    (size, rule) => ({
      length: Math.max(
        0,
        size.length -
          rule.L -
          rule.Lply * thickness -
          (rule.Ledge ?? 0) * options.edgeBandThickness,
      ),
      width: Math.max(
        0,
        size.width -
          rule.W -
          rule.Wply * thickness -
          (rule.Wedge ?? 0) * options.edgeBandThickness,
      ),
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
  const rule = resolvePanelTemplateRule(options.panelGrainRules, itemKey, code);
  if (rule === 'any' || !rule) return options.grain;
  return rule;
}

function edgeCode(material: string, thickness: number) {
  const token =
    material
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .toUpperCase()
      .slice(0, 12) || 'EDGE';
  return (
    'EB-' + token + '-' + String(Math.round(thickness * 10)).padStart(2, '0')
  );
}

export function edgeDetail(
  itemKey: CutlistItemKey,
  code: string,
  panelName: string,
  edge: string,
  options: CutlistBuildOptions,
  panelLength = 0,
  panelWidth = 0,
) {
  const details = edgeBandingDetails(
    itemKey,
    code,
    panelName,
    edge,
    options,
    panelLength,
    panelWidth,
  );
  const groups = new Map<
    string,
    { sides: EdgeBandSide[]; material: string; thickness: number; code: string }
  >();
  (
    Object.entries(details) as [
      EdgeBandSide,
      EdgeBandingDetails[EdgeBandSide],
    ][]
  ).forEach(([side, value]) => {
    if (value.material === 'No edge band') return;
    const key = value.material + '|' + value.thickness + '|' + value.code;
    const group = groups.get(key) ?? {
      sides: [],
      material: value.material,
      thickness: value.thickness,
      code: value.code,
    };
    group.sides.push(side);
    groups.set(key, group);
  });
  const entries = [...groups.values()].map(
    (group) =>
      group.sides.join('/') +
      ' ' +
      group.material +
      ' (' +
      group.thickness +
      ' mm · ' +
      group.code +
      ')',
  );
  return entries.length ? entries.join(' · ') : 'No edge band';
}

export function edgeBandingDetails(
  itemKey: CutlistItemKey,
  code: string,
  panelName: string,
  edge: string,
  options: CutlistBuildOptions,
  panelLength = 0,
  panelWidth = 0,
): EdgeBandingDetails {
  const noBand = {
    material: 'No edge band',
    thickness: 0,
    code: '—',
    dimension: 0,
  };
  const exactRule = resolvePanelTemplateRule(
    options.panelEdgeBandingRules,
    itemKey,
    code,
  );
  if (
    !exactRule &&
    (edge === 'No edge band' || options.edgeBandingPreset === 'none')
  )
    return { L1: noBand, L2: noBand, W1: noBand, W2: noBand };
  if (!exactRule && edge === 'Polished edge') {
    const polished = {
      material: edge,
      thickness: 0,
      code: 'POLISHED',
      dimension: panelLength,
    };
    return {
      L1: { ...polished, dimension: panelLength },
      L2: { ...polished, dimension: panelLength },
      W1: { ...polished, dimension: panelWidth },
      W2: { ...polished, dimension: panelWidth },
    };
  }
  const isBack = panelName.toLowerCase().includes('back panel');
  const isSide = panelName.toLowerCase().includes('side');
  const sides: EdgeBandSide[] =
    options.edgeBandingPreset === 'all'
      ? ['L1', 'L2', 'W1', 'W2']
      : options.edgeBandingPreset === 'lengths'
        ? ['L1', 'L2']
        : ['W1', 'W2'];
  const carcassColour =
    options.outerLaminate ||
    options.innerLaminate ||
    options.edgeBandingMaterial;
  const shutterColour =
    options.shutterFinishSeparate && options.shutterLaminateOut
      ? options.shutterLaminateOut
      : carcassColour;
  const materials = { ...options.edgeBandingSideMaterials };
  (['L1', 'L2', 'W1', 'W2'] as EdgeBandSide[]).forEach((side) => {
    if (
      !materials[side] ||
      materials[side] === 'edge band' ||
      materials[side] === 'shutter edge band'
    ) {
      materials[side] = side.startsWith('W') ? shutterColour : carcassColour;
    }
  });
  if (isSide && options.panelFitMode === 'outer-to-outer') {
    materials.L1 = shutterColour;
    materials.L2 = shutterColour;
    materials.W1 = carcassColour;
    materials.W2 = carcassColour;
  }
  return (['L1', 'L2', 'W1', 'W2'] as EdgeBandSide[]).reduce((result, side) => {
    const dimension = side.startsWith('L') ? panelLength : panelWidth;
    const custom = exactRule?.[side];
    const material =
      custom?.material || materials[side] || options.edgeBandingMaterial;
    const thickness = custom?.thickness ?? options.edgeBandThickness;
    const isEnabled =
      Boolean(custom?.material || custom?.thickness !== undefined) ||
      (!isBack &&
        edge !== 'No edge band' &&
        options.edgeBandingPreset !== 'none' &&
        sides.includes(side));
    result[side] =
      !isEnabled || material === 'No edge band' || thickness === 0
        ? noBand
        : {
            material,
            thickness,
            code: edgeCode(material, thickness),
            dimension,
          };
    return result;
  }, {} as EdgeBandingDetails);
}

function applyEdgeBandSize(
  itemKey: CutlistItemKey,
  code: string,
  panelName: string,
  edge: string,
  length: number,
  width: number,
  options: CutlistBuildOptions,
) {
  if (!options.edgeBandThicknessAffectsCutSize) return { length, width };
  const bands = edgeBandingDetails(
    itemKey,
    code,
    panelName,
    edge,
    options,
    length,
    width,
  );
  return {
    length: Math.max(0, length - bands.W1.thickness - bands.W2.thickness),
    width: Math.max(0, width - bands.L1.thickness - bands.L2.thickness),
  };
}

function shutterOptionsFor(options: CutlistBuildOptions, isShutter = false) {
  const edgeBandThickness = isShutter
    ? (options.shutterEdgeBandThicknessOverride ?? options.edgeBandThickness)
    : options.edgeBandThickness;
  if (!options.shutterFinishSeparate)
    return edgeBandThickness === options.edgeBandThickness
      ? options
      : { ...options, edgeBandThickness };
  return resolveCutlistOptions({
    ...options,
    innerLaminate: options.shutterLaminateIn,
    outerLaminate: options.shutterLaminateOut,
    innerLaminateThickness: options.shutterLaminateThickness,
    outerLaminateThickness: options.shutterLaminateThickness,
    matchLaminateSides: false,
    edgeBandThickness,
    edgeBandingMaterial: options.shutterEdgeBandMaterial,
  });
}

function panelFinishOptions(
  panelName: string,
  code: string,
  options: CutlistBuildOptions,
) {
  const isShutter = panelName.toLowerCase().includes('shutter');
  const isSide =
    code.endsWith('-LV') ||
    code.endsWith('-RV') ||
    code.includes('-COR-LV') ||
    code.includes('-COR-RV');
  const useShutterFinish =
    isShutter ||
    (isSide &&
      (options.shutterSide === 'both' ||
        (options.shutterSide === 'left' &&
          (code.endsWith('-LV') || code.includes('-COR-LV'))) ||
        (options.shutterSide === 'right' &&
          (code.endsWith('-RV') || code.includes('-COR-RV')))));
  return useShutterFinish ? shutterOptionsFor(options, isShutter) : options;
}

function applyShutterFinish(
  rows: CutlistPanel[],
  options: CutlistBuildOptions,
  itemKey: CutlistItemKey,
) {
  return rows.map((row) => {
    const isShutter = row.panel.toLowerCase().includes('shutter');
    const isSide =
      row.code.endsWith('-LV') ||
      row.code.endsWith('-RV') ||
      row.code.includes('-COR-LV') ||
      row.code.includes('-COR-RV');
    const useShutterFinish =
      isShutter ||
      (isSide &&
        (options.shutterSide === 'both' ||
          (options.shutterSide === 'left' &&
            (row.code.endsWith('-LV') || row.code.includes('-COR-LV'))) ||
          (options.shutterSide === 'right' &&
            (row.code.endsWith('-RV') || row.code.includes('-COR-RV')))));
    if (!useShutterFinish) return row;
    const shutterOptions = shutterOptionsFor(options, isShutter);
    return {
      ...row,
      innerLaminate: shutterOptions.innerLaminate,
      outerLaminate: shutterOptions.outerLaminate,
      innerLaminateThickness: shutterOptions.innerLaminateThickness,
      outerLaminateThickness: shutterOptions.outerLaminateThickness,
      edge: edgeDetail(
        itemKey,
        row.code,
        row.panel,
        row.edge,
        shutterOptions,
        row.length,
        row.width,
      ),
      edgeBanding: edgeBandingDetails(
        itemKey,
        row.code,
        row.panel,
        row.edge,
        shutterOptions,
        row.length,
        row.width,
      ),
    };
  });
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
  thicknessOverride?: number,
): CutlistPanel {
  const options = resolveCutlistOptions(buildOptions);
  const isBackPanel = name.toLowerCase().includes('back panel');
  const thickness =
    thicknessOverride ??
    (isBackPanel ? options.backPanelThickness : options.plyThickness);
  const edgeOptions = panelFinishOptions(name, code, options);
  const cleared = applyPanelClearance(
    item.key,
    code,
    Math.max(0, Math.round(length)),
    Math.max(0, Math.round(panelWidth)),
    edgeOptions,
    thickness,
  );
  const sized = applyEdgeBandSize(
    item.key,
    code,
    name,
    edge,
    cleared.length,
    cleared.width,
    edgeOptions,
  );
  const normalizedLength = sized.length;
  const normalizedWidth = sized.width;
  const manufacturing = manufacturingForPanel(
    item.key,
    name,
    normalizedLength,
    normalizedWidth,
    options,
    code,
  );
  return {
    id: `${code}-${options.createPanelId?.() ?? globalThis.crypto.randomUUID()}`,
    item: item.label,
    panel: name,
    code,
    length: normalizedLength,
    width: normalizedWidth,
    quantity: Math.max(0, Math.round(quantity * Math.max(1, cabinetCount))),
    material: isBackPanel
      ? `${options.backPanelThickness} mm ${options.backingMaterial}`
      : `${options.plyThickness} mm ${options.carcassMaterial}`,
    thickness,
    edge: edgeDetail(
      item.key,
      code,
      name,
      edge,
      edgeOptions,
      normalizedLength,
      normalizedWidth,
    ),
    edgeBanding: edgeBandingDetails(
      item.key,
      code,
      name,
      edge,
      edgeOptions,
      normalizedLength,
      normalizedWidth,
    ),
    fitMode: options.panelFitMode,
    grain: isBackPanel
      ? 'none'
      : (grain ?? resolvePanelGrain(item.key, code, options)),
    innerLaminate: options.innerLaminate,
    innerLaminateThickness: options.innerLaminateThickness,
    outerLaminate: options.outerLaminate,
    outerLaminateThickness: options.outerLaminateThickness,
    laminateApplication: options.laminateApplication,
    matchLaminateSides: options.matchLaminateSides,
    backingThickness: isBackPanel
      ? options.backPanelThickness
      : options.backingThickness,
    construction: options.construction,
    hardware: options.hardware,
    finish: options.finish,
    doorCount: options.doorCount,
    machiningReviewed:
      resolvePanelTemplateRule(options.panelHoleRules, item.key, code) !==
        undefined ||
      resolvePanelTemplateRule(options.panelGrooveRules, item.key, code) !==
        undefined,
    hardwareItems: manufacturing.hardwareItems,
    machining: manufacturing.machining,
  };
}

export function cutlistShelfPanels(
  item: CutlistItem,
  dimensions: { width: number; height: number; depth: number },
  cabinetCount: number,
  buildOptions: Partial<CutlistBuildOptions> = {},
): CutlistPanel[] {
  const options = resolveCutlistOptions(buildOptions);
  const count = Math.max(1, Math.round(cabinetCount));
  const width = Math.max(50, dimensions.width - 2 * options.plyThickness);
  const depth = Math.max(50, dimensions.depth);
  const rows: CutlistPanel[] = [];
  const unitPrefix =
    item.key === 'kitchen_base'
      ? 'KB'
      : item.key === 'kitchen_platform'
        ? 'KP'
        : item.key === 'kitchen_overhead'
          ? 'KO'
          : item.key === 'kitchen_loft'
            ? 'KL'
            : item.key === 'loft'
              ? 'LF'
              : item.key === 'individual'
                ? 'IND'
                : item.key === 'crockery'
                  ? 'CR'
                  : item.key === 'overhead'
                    ? 'OH'
                    : item.key === 'tall_unit'
                      ? 'TU'
                      : item.key === 'shoe_unit'
                        ? 'SU'
                        : item.key === 'tv_unit'
                          ? 'TV'
                          : item.key === 'pooja_unit'
                            ? 'PJ'
                            : item.key === 'study_unit'
                              ? 'ST'
                              : 'WR';
  const addShelves = (
    prefix: string,
    name: string,
    quantity: number,
    shelfWidth: number,
  ) => {
    for (let index = 1; index <= quantity; index += 1) {
      rows.push(
        createCutlistPanel(
          item,
          name,
          `${unitPrefix}-${prefix}-${index}`,
          shelfWidth,
          depth,
          count,
          1,
          options,
        ),
      );
    }
  };
  const standardShelfCounts: Partial<Record<CutlistItemKey, number>> = {
    wardrobe: 4,
    kitchen_base: 1,
    kitchen_overhead: 1,
    overhead: 1,
    individual: 3,
    crockery: 4,
    tall_unit: 5,
    shoe_unit: 5,
    tv_unit: 1,
    pooja_unit: 3,
    study_unit: 3,
  };
  const manualShelfCount =
    options.fullFixedShelfCount +
    options.fullLooseShelfCount +
    options.halfFixedShelfCount +
    options.halfLooseShelfCount;
  const standardShelfCount =
    options.shelfPlanMode === 'standard'
      ? options.unitVariant === 'corner'
        ? 2
        : (standardShelfCounts[item.key] ?? 0)
      : 0;
  if (options.unitVariant === 'corner') {
    const cornerShelfCount =
      manualShelfCount > 0 || options.shelfPlanMode === 'manual'
        ? manualShelfCount
        : standardShelfCount;
    const leftWidth = Math.max(
      100,
      options.cornerLeftWidth || Math.round(dimensions.width / 2),
    );
    const rightWidth = Math.max(
      100,
      options.cornerRightWidth || Math.round(dimensions.width / 2),
    );
    for (let index = 1; index <= cornerShelfCount; index += 1) {
      rows.push(
        createCutlistPanel(
          item,
          'Corner left shelf',
          `${unitPrefix}-COR-SF-L-${index}`,
          Math.max(
            50,
            leftWidth - options.cornerPostWidth - options.plyThickness,
          ),
          depth,
          1,
          count,
          options,
        ),
        createCutlistPanel(
          item,
          'Corner right shelf',
          `${unitPrefix}-COR-SF-R-${index}`,
          Math.max(
            50,
            rightWidth - options.cornerPostWidth - options.plyThickness,
          ),
          depth,
          1,
          count,
          options,
        ),
      );
    }
  } else {
    addShelves(
      'SF-F',
      'Full fixed shelf',
      manualShelfCount > 0 || options.shelfPlanMode === 'manual'
        ? options.fullFixedShelfCount
        : standardShelfCount,
      width,
    );
    addShelves('SF-L', 'Full loose shelf', options.fullLooseShelfCount, width);
    addShelves(
      'SH-F',
      'Half fixed shelf',
      options.halfFixedShelfCount,
      width / 2,
    );
    addShelves(
      'SH-L',
      'Half loose shelf',
      options.halfLooseShelfCount,
      width / 2,
    );
  }
  if (item.key === 'crockery') {
    for (
      let index = 1;
      index <= Math.max(0, Math.round(options.glassShelfCount));
      index += 1
    ) {
      rows.push(
        createCutlistPanel(
          item,
          'Glass shelf',
          `${unitPrefix}-GLASS-${index}`,
          Math.max(50, width - 50),
          Math.max(50, depth - 60),
          1,
          count,
          options,
          'Polished edge',
          'none',
        ),
      );
    }
  }
  options.shelfVerticalHeights.forEach((shelfHeight, index) => {
    rows.push(
      createCutlistPanel(
        item,
        'Half shelf vertical support',
        `${unitPrefix}-V-SH-${index + 1}`,
        shelfHeight,
        depth,
        count,
        1,
        options,
      ),
    );
  });
  return rows;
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
  const drawerHeight = Math.max(50, options.drawerHeight);
  const fullCount = Math.max(
    0,
    Math.round(options.fullDrawerCount || options.drawerCount),
  );
  const halfCount = Math.max(0, Math.round(options.halfDrawerCount));
  const innerWidth = Math.max(50, width - 2 * options.plyThickness);
  const drawerDepth = Math.max(
    50,
    depth -
      Math.max(
        options.drawerRunnerClearance,
        options.deductions.drawerDepthDeduction,
      ),
  );
  const rows: CutlistPanel[] = [];
  const addDrawer = (prefix: string, number: number, openingWidth: number) => {
    const drawerWidth = Math.max(50, openingWidth);
    const drawerBoxWidth = Math.max(
      50,
      openingWidth -
        2 * options.plyThickness -
        Math.max(
          options.drawerWidthClearance,
          options.deductions.drawerChannelDeduction,
        ),
    );
    const createDrawerPart = (
      name: string,
      code: string,
      length: number,
      panelWidth: number,
      quantity: number,
      thickness = options.plyThickness,
      laminateOverride?: string,
    ) => {
      const panel = createCutlistPanel(
        item,
        name,
        code,
        length,
        panelWidth,
        quantity,
        count,
        options,
        undefined,
        undefined,
        thickness,
      );
      return {
        ...panel,
        thickness,
        material: `${thickness} mm ${options.carcassMaterial}`,
        innerLaminate: laminateOverride ?? panel.innerLaminate,
        outerLaminate: laminateOverride ?? panel.outerLaminate,
      };
    };
    rows.push(
      createDrawerPart(
        'Drawer front (box)',
        `${item.key.toUpperCase()}-${prefix}${number}-FRONT`,
        drawerHeight,
        drawerWidth,
        1,
      ),
      createDrawerPart(
        'Drawer back',
        `${item.key.toUpperCase()}-${prefix}${number}-BACK`,
        drawerHeight,
        drawerBoxWidth,
        1,
      ),
      createDrawerPart(
        'Drawer side',
        `${item.key.toUpperCase()}-${prefix}${number}-SIDE`,
        drawerDepth,
        drawerHeight,
        2,
      ),
      createDrawerPart(
        'Drawer bottom',
        `${item.key.toUpperCase()}-${prefix}${number}-BOTTOM`,
        drawerBoxWidth,
        Math.max(50, drawerDepth - options.deductions.drawerBottomDeduction),
        1,
        options.drawerBottomThickness,
      ),
      createDrawerPart(
        'Drawer fascia',
        `${item.key.toUpperCase()}-${prefix}${number}-FASCIA`,
        drawerHeight,
        openingWidth,
        1,
        options.plyThickness,
        options.shutterFinishSeparate
          ? options.shutterLaminateOut
          : options.outerLaminate,
      ),
    );
  };
  for (let index = 1; index <= fullCount; index += 1) {
    addDrawer('DF', index, innerWidth);
  }
  for (let index = 1; index <= halfCount; index += 1) {
    addDrawer('DH', index, innerWidth / 2);
  }
  for (
    let index = 1;
    index <= Math.max(0, Math.round(options.drawerDummyCount));
    index += 1
  ) {
    rows.push(
      createCutlistPanel(
        item,
        'Drawer dummy / false front',
        `${item.key.toUpperCase()}-DUMMY-${index}`,
        options.drawerDummyHeight,
        50,
        1,
        count,
        options,
      ),
    );
  }
  return rows;
}

export function cutlistAccessoryPanels(
  item: CutlistItem,
  dimensions: { width: number; height: number; depth: number },
  cabinetCount: number,
  buildOptions: Partial<CutlistBuildOptions> = {},
): CutlistPanel[] {
  const options = resolveCutlistOptions(buildOptions);
  const count = Math.max(1, Math.round(cabinetCount));
  const rows: CutlistPanel[] = [];
  if (options.skirtingHeight > 0 && options.skirtingType !== 'none') {
    const prefix = item.key.toUpperCase();
    const frontLength =
      options.skirtingLength > 0 ? options.skirtingLength : dimensions.width;
    const addSkirting = (name: string, code: string, length: number) => {
      const panel = createCutlistPanel(
        item,
        name,
        `${prefix}-${code}`,
        length,
        options.skirtingHeight,
        1,
        count,
        options,
      );
      rows.push({
        ...panel,
        innerLaminate: options.outerLaminate,
        outerLaminate: options.outerLaminate,
      });
    };
    addSkirting('Front skirting', 'SKIRT-F', frontLength);
    if (
      options.skirtingType === 'front_side' ||
      options.skirtingType === 'front_both'
    ) {
      addSkirting('Left skirting', 'SKIRT-L', dimensions.depth);
    }
    if (options.skirtingType === 'front_both') {
      addSkirting('Right skirting', 'SKIRT-R', dimensions.depth);
    }
  }
  const pattiCount =
    options.pattiCount > 0
      ? Math.round(options.pattiCount)
      : options.unitVariant === 'frame'
        ? Math.ceil(dimensions.width / 350) + 2
        : 0;
  for (let index = 1; index <= Math.max(0, pattiCount); index += 1) {
    rows.push(
      createCutlistPanel(
        item,
        'Patti / loft rail',
        `${item.key.toUpperCase()}-PATTI-${index}`,
        options.pattiLength > 0 ? options.pattiLength : dimensions.width,
        options.pattiHeight,
        1,
        count,
        options,
      ),
    );
  }
  for (let index = 1; index <= options.fillerQuantity; index += 1) {
    const fillerType = options.fillerType;
    const isTop = fillerType === 'top';
    const isSide = fillerType === 'left' || fillerType === 'right';
    const fillerLength = isTop
      ? options.fillerHeight
      : isSide
        ? dimensions.height
        : options.fillerHeight;
    const fillerWidth = isTop ? dimensions.width : options.fillerWidth;
    const fillerName =
      fillerType === 'left'
        ? 'Left filler'
        : fillerType === 'right'
          ? 'Right filler'
          : fillerType === 'top'
            ? 'Top filler'
            : 'Center filler';
    rows.push(
      (() => {
        const panel = createCutlistPanel(
          item,
          fillerName,
          `${item.key.toUpperCase()}-FILL-${fillerType.toUpperCase()}-${index}`,
          fillerLength,
          fillerWidth,
          1,
          count,
          options,
        );
        return {
          ...panel,
          innerLaminate: options.outerLaminate,
          outerLaminate: options.outerLaminate,
        };
      })(),
    );
  }
  return rows.map((row) => {
    const shutterOptions = shutterOptionsFor(options);
    return {
      ...row,
      innerLaminate: shutterOptions.outerLaminate,
      outerLaminate: shutterOptions.outerLaminate,
      innerLaminateThickness: shutterOptions.outerLaminateThickness,
      outerLaminateThickness: shutterOptions.outerLaminateThickness,
      edge: edgeDetail(
        item.key,
        row.code,
        row.panel,
        row.edge,
        shutterOptions,
        row.length,
        row.width,
      ),
      edgeBanding: edgeBandingDetails(
        item.key,
        row.code,
        row.panel,
        row.edge,
        shutterOptions,
        row.length,
        row.width,
      ),
    };
  });
}

export function cutlistPanels(
  item: CutlistItem,
  dimensions: { width: number; height: number; depth: number },
  cabinetCount: number,
  buildOptions: Partial<CutlistBuildOptions> = {},
  shutterThickness?: number,
): CutlistPanel[] {
  const width = Math.max(0, dimensions.width);
  const height = Math.max(0, dimensions.height);
  const depth = Math.max(0, dimensions.depth);
  const count = Math.max(1, Math.round(cabinetCount));
  const options = resolveCutlistOptions(buildOptions);
  const deductions = options.deductions;
  const topDepth =
    options.unitVariant === 'top_extended'
      ? depth + options.topExtensionDepth
      : depth;
  const panel = (
    name: string,
    code: string,
    length: number,
    panelWidth: number,
    quantity: number,
    edge = '0.8 mm edge band',
    grain?: CutlistPanel['grain'],
  ): CutlistPanel => {
    const isBackPanel = name.toLowerCase().includes('back panel');
    const edgeOptions = panelFinishOptions(name, code, options);
    const cleared = applyPanelClearance(
      item.key,
      code,
      Math.max(0, Math.round(length)),
      Math.max(0, Math.round(panelWidth)),
      edgeOptions,
      name.toLowerCase().includes('shutter') && !code.includes('DUMMY')
        ? (shutterThickness ?? options.plyThickness)
        : isBackPanel
          ? options.backPanelThickness
          : options.plyThickness,
    );
    const sized = applyEdgeBandSize(
      item.key,
      code,
      name,
      edge,
      cleared.length,
      cleared.width,
      edgeOptions,
    );
    const normalizedLength = sized.length;
    const normalizedWidth = sized.width;
    const manufacturing = manufacturingForPanel(
      item.key,
      name,
      normalizedLength,
      normalizedWidth,
      options,
      code,
    );
    return {
      id: `${code}-${options.createPanelId?.() ?? globalThis.crypto.randomUUID()}`,
      item: item.label,
      panel: name,
      code,
      length: normalizedLength,
      width: normalizedWidth,
      quantity: Math.max(0, Math.round(quantity * count)),
      material: isBackPanel
        ? `${options.backPanelThickness} mm ${options.backingMaterial}`
        : `${options.plyThickness} mm ${options.carcassMaterial}`,
      thickness: isBackPanel
        ? options.backPanelThickness
        : options.plyThickness,
      edge: edgeDetail(
        item.key,
        code,
        name,
        edge,
        edgeOptions,
        normalizedLength,
        normalizedWidth,
      ),
      edgeBanding: edgeBandingDetails(
        item.key,
        code,
        name,
        edge,
        edgeOptions,
        normalizedLength,
        normalizedWidth,
      ),
      fitMode: options.panelFitMode,
      grain:
        name === 'Back panel'
          ? 'none'
          : (grain ?? resolvePanelGrain(item.key, code, options)),
      innerLaminate: options.innerLaminate,
      innerLaminateThickness: options.innerLaminateThickness,
      outerLaminate: options.outerLaminate,
      outerLaminateThickness: options.outerLaminateThickness,
      laminateApplication: options.laminateApplication,
      matchLaminateSides: options.matchLaminateSides,
      backingThickness: isBackPanel
        ? options.backPanelThickness
        : options.backingThickness,
      construction: options.construction,
      hardware: options.hardware,
      finish: options.finish,
      doorCount: options.doorCount,
      machiningReviewed:
        resolvePanelTemplateRule(options.panelHoleRules, item.key, code) !==
          undefined ||
        resolvePanelTemplateRule(options.panelGrooveRules, item.key, code) !==
          undefined,
      hardwareItems: manufacturing.hardwareItems,
      machining: manufacturing.machining,
    };
  };
  const prefix =
    item.key === 'kitchen_base'
      ? 'KB'
      : item.key === 'kitchen_platform'
        ? 'KP'
        : item.key === 'kitchen_overhead'
          ? 'KO'
          : item.key === 'kitchen_loft'
            ? 'KL'
            : item.key === 'loft'
              ? 'LF'
              : item.key === 'individual'
                ? 'IND'
                : item.key === 'crockery'
                  ? 'CR'
                  : item.key === 'overhead'
                    ? 'OH'
                    : item.key === 'tall_unit'
                      ? 'TU'
                      : item.key === 'shoe_unit'
                        ? 'SU'
                        : item.key === 'tv_unit'
                          ? 'TV'
                          : item.key === 'pooja_unit'
                            ? 'PJ'
                            : item.key === 'study_unit'
                              ? 'ST'
                              : 'WR';
  const rows: CutlistPanel[] = [];
  const add = (
    name: string,
    code: string,
    length: number,
    panelWidth: number,
    quantity = 1,
    edge = '0.8 mm edge band',
    grain?: CutlistPanel['grain'],
  ) =>
    rows.push(
      panel(
        name,
        `${prefix}-${code}`,
        length,
        panelWidth,
        quantity,
        edge,
        grain,
      ),
    );

  if (options.unitVariant === 'corner') {
    const leftWidth = Math.max(
      100,
      options.cornerLeftWidth || Math.round(width / 2),
    );
    const rightWidth = Math.max(
      100,
      options.cornerRightWidth || Math.round(width / 2),
    );
    const returnDepth = Math.max(100, options.cornerReturnDepth || depth);
    const postWidth = Math.max(25, options.cornerPostWidth);
    const leftWing = Math.max(50, leftWidth - postWidth - options.plyThickness);
    const rightWing = Math.max(
      50,
      rightWidth - postWidth - options.plyThickness,
    );
    add('Corner left wing / side panel', 'COR-LV', height, returnDepth);
    add('Corner right wing / side panel', 'COR-RV', height, returnDepth);
    add(
      'Corner left top panel',
      'COR-L-TOP',
      leftWing,
      returnDepth - deductions.carcassDepthDeduction,
    );
    add(
      'Corner right top panel',
      'COR-R-TOP',
      rightWing,
      returnDepth - deductions.carcassDepthDeduction,
    );
    add(
      'Corner left bottom panel',
      'COR-L-BOT',
      leftWing,
      returnDepth - deductions.carcassDepthDeduction,
    );
    add(
      'Corner right bottom panel',
      'COR-R-BOT',
      rightWing,
      returnDepth - deductions.carcassDepthDeduction,
    );
    add(
      'Corner left back panel',
      'COR-BP-L',
      height,
      Math.max(50, leftWidth - options.plyThickness),
      1,
      'No edge band',
      'none',
    );
    add(
      'Corner right back panel',
      'COR-BP-R',
      height,
      Math.max(50, rightWidth - options.plyThickness),
      1,
      'No edge band',
      'none',
    );
    add('Corner post / filler', 'COR-POST', height, postWidth);
    const cornerShutterCount = Math.max(
      0,
      Math.round(options.cornerShutterCount),
    );
    for (let index = 1; index <= cornerShutterCount; index += 1) {
      const left = index % 2 === 1;
      const shutterWidth = left ? leftWing : rightWing;
      add(
        left ? 'Corner left shutter' : 'Corner right shutter',
        `COR-SH-${index}`,
        Math.max(50, height - deductions.shutterClearance),
        Math.max(50, shutterWidth - deductions.shutterWidthDeduction),
        1,
        '0.8 mm edge band',
        'length',
      );
    }
    return applyShutterFinish(rows, options, item.key);
  }

  if (options.unitVariant === 'frame') {
    add('Frame patta top', 'FP-TOP', width, options.framePattaWidth);
    add('Frame patta bottom', 'FP-BOT', width, options.framePattaWidth);
    add('Frame patta left', 'FP-LV', height, options.framePattaWidth);
    add('Frame patta right', 'FP-RV', height, options.framePattaWidth);
  }

  // Factory names are deliberately explicit: the label must identify the
  // panel's handedness and not force the operator to infer it from quantity.
  add('Left vertical / side panel', 'LV', height, depth);
  add('Right vertical / side panel', 'RV', height, depth);
  if (item.key !== 'kitchen_platform') {
    add(
      'Top panel',
      'TOP',
      width - 2 * options.plyThickness,
      topDepth - deductions.carcassDepthDeduction,
    );
  }
  add(
    'Bottom panel',
    'BOT',
    width - 2 * options.plyThickness,
    depth - deductions.carcassDepthDeduction,
  );
  if (item.key === 'kitchen_platform') {
    for (
      let index = 1;
      index <= Math.max(0, Math.round(options.platformDividerCount));
      index += 1
    ) {
      add(
        'Platform divider',
        `DIV-${index}`,
        height - deductions.carcassWidthDeduction,
        depth - deductions.carcassDepthDeduction,
      );
    }
  }
  for (
    let index = 1;
    index <= Math.max(0, Math.round(options.centerVerticalCount));
    index += 1
  ) {
    add(
      'Centre vertical panel',
      `CV-${index}`,
      height - deductions.carcassWidthDeduction,
      depth - deductions.carcassDepthDeduction,
    );
  }
  for (
    let index = 1;
    index <= Math.max(0, Math.round(options.tieCount));
    index += 1
  ) {
    add(
      'Tie / rail',
      `TIE-${index}`,
      width - 2 * options.plyThickness - deductions.carcassWidthDeduction,
      options.tieHeight,
    );
  }

  const backWidth = Math.max(50, width - 2 * options.plyThickness);
  add('Back panel', 'BP', height, backWidth, 1, 'No edge band', 'none');

  const variantShutterCount =
    options.unitVariant === 'open' ||
    options.unitVariant === 'drawer' ||
    options.unitVariant === 'glass' ||
    options.unitVariant === 'bottle_pullout' ||
    options.unitVariant === 'tandem2' ||
    options.unitVariant === 'tandem3'
      ? 0
      : options.unitVariant === 'single' ||
          options.unitVariant === 'lift' ||
          options.unitVariant === 'sink'
        ? 1
        : options.unitVariant === 'double'
          ? 2
          : options.doorStyle === 'sliding'
            ? options.slidingDoorCount
            : Math.max(
                1,
                Math.round(options.shutterCount || options.doorCount),
              );
  const shutterCount = variantShutterCount;
  const shutterHeight =
    options.doorStyle === 'sliding'
      ? Math.max(50, height - options.slidingDoorHeightDeduction)
      : Math.max(50, height - deductions.shutterClearance);
  const shutterWidth =
    options.doorStyle === 'sliding'
      ? Math.max(
          50,
          (width + options.slidingDoorOverlap * (shutterCount - 1)) /
            Math.max(1, shutterCount),
        )
      : Math.max(
          50,
          (width - deductions.shutterWidthDeduction) /
            Math.max(1, shutterCount),
        );
  const shutterRows = Math.max(1, Math.round(options.shutterRowCount));
  for (let row = 1; row <= shutterRows; row += 1) {
    for (let index = 1; index <= shutterCount; index += 1) {
      const rowCode = shutterRows === 1 ? `SH-${index}` : `SH-R${row}-${index}`;
      add(
        options.doorStyle === 'sliding'
          ? `Sliding shutter ${row}-${index}`
          : `Shutter ${row}-${index}`,
        rowCode,
        shutterHeight / shutterRows,
        shutterWidth,
        1,
        '0.8 mm edge band',
        'length',
      );
    }
  }
  if (options.doorStyle === 'sliding') {
    for (
      let index = 1;
      index <= Math.max(0, Math.round(options.slidingDummyCount));
      index += 1
    ) {
      add(
        'Sliding shutter dummy / track rail',
        `SL-DUMMY-${index}`,
        options.slidingDummyLength > 0 ? options.slidingDummyLength : width,
        options.slidingDummyWidth,
        1,
      );
    }
  }
  return applyShutterFinish(rows, options, item.key);
}
import {
  manufacturingForPanel,
  type HardwareInstruction,
  type MachiningOperation,
} from './manufacturing-rules';
