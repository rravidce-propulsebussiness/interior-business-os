import { assertBoardCoverage } from '../data/board-coverage';
import { boqWalls } from '../data/boq-walls';
import { boqKitchenMeasures } from '../data/boq-kitchens';
import { boqRoomFlooring } from '../data/boq-room-flooring';
import {
  boqBathroomSchedules,
  boqEstimateRows,
  boqFloorCounts,
  boqMeasuredFinishes,
  boqTerraceWaterproofingArea,
  boqOpeningSchedules,
} from '../data/boq-floor-counts';
import { cutlistUnitFinish } from '../data/cutlist-unit-finish';
import { boqSlab } from '../data/floor-rows';
import { calculateSftEstimate } from '@business-os/core/sft-quotation';
import {
  FLOOR_COUNT_FIELDS,
  floorsFromQuote,
  generateQuotationBoq,
  parseFeet,
  parseOpenings,
  parseSizes,
} from '@business-os/core/construction-boq';
import {
  manualLine,
  manualLineInputSchema,
  noDiscount,
  quotationTotals,
} from '@business-os/quotation-engine';
import {
  BOARD_SIZES,
  CUTLIST_ITEMS,
  DEFAULT_CUTLIST_OPTIONS,
  checkBoardFit,
  createCutlistPanel,
  cutlistPanels,
  generateWardrobePanels,
  optimizeBoardLayout,
  wardrobeDefaults,
  withUnitFinish,
  type CutlistPanel,
  type CutlistBuildOptions,
} from '@business-os/cutlist-engine';
import type { WorkspaceData } from '../data/workspace-types';

export function constructionQuote(data: WorkspaceData) {
  return calculateSftEstimate({
    rows: data.rows,
    slabThicknessIn: data.slabThicknessIn ?? '5',
    materialIds: [],
    packageId: null,
  });
}
export function interiorQuote(data: WorkspaceData) {
  if (
    !Array.isArray(data.lines) ||
    data.lines.length < 1 ||
    data.lines.length > 200
  )
    throw new Error('Add between 1 and 200 quotation lines.');
  const lines = data.lines.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid quotation line.');
    const input = manualLineInputSchema.parse({
      name: value.name,
      quantity: value.quantity,
      rate: value.rate,
      unit: value.unit,
      area_id: null,
      sort_order: index,
      optional: false,
      description: '',
      discount: noDiscount,
      reason: 'Prepared as a local estimate',
      estimated_cost_rate: null,
    });
    return { ...manualLine(input), optional: false };
  });
  const totals = quotationTotals(lines, {
    kind: 'percentage',
    value: String(data.discount ?? '0'),
  });
  return { lines, totals };
}
export function constructionBoq(data: WorkspaceData) {
  const details = constructionQuote({
    ...data,
    rows: boqEstimateRows(data.rows, FLOOR_COUNT_FIELDS),
    slabThicknessIn: boqSlab(data.slabThicknessIn),
  });
  const internalPlasterCoats = data.internalPlasterCoats === 2 ? 2 : 1;
  const externalPlasterCoats = data.externalPlasterCoats === 2 ? 2 : 1;
  const rows = data.rows as WorkspaceData[];
  const { measuredRows, windowSizes, doorSizes } = boqOpeningSchedules(
    details.rows.flatMap((row, index) =>
      floorsFromQuote({ ...details, rows: [row] }).map(({ name }) => ({
        floor: name,
        inputs: rows[index]!,
      })),
    ),
    parseOpenings,
  );
  const bathrooms = boqBathroomSchedules(measuredRows, parseSizes);
  const kitchens = boqKitchenMeasures(bathrooms.measuredRows);
  const floors = boqFloorCounts(kitchens.measuredRows, FLOOR_COUNT_FIELDS);
  const walls = boqWalls(kitchens.measuredRows, parseFeet);
  const roomFlooring = boqRoomFlooring(kitchens.measuredRows, parseFeet);
  const measuredFinishes = boqMeasuredFinishes(kitchens.measuredRows);
  const finishes = Object.fromEntries(
    floorsFromQuote(details).map(({ name }) => {
      const rooms = roomFlooring.get(name);
      return [
        name,
        {
          internalPlasterCoats,
          externalPlasterCoats,
          bathroomSizes: bathrooms.schedules.get(name),
          kitchenMeasurements: kitchens.schedules.get(name),
          rooms,
          excludeRoomFlooring: rooms?.length === 0,
          ...measuredFinishes.get(name),
        },
      ];
    }),
  );
  return generateQuotationBoq({
    details,
    counts: { finishes, floors, windowSizes, doorSizes, walls },
    settings: { readyMixConcrete: data.readyMixConcrete === 0 ? 0 : 1 },
    stageColumns: true,
    splitBeamSlab: true,
    terraceWaterproofingSqft: boqTerraceWaterproofingArea(
      data.terraceWaterproofingSqft,
    ),
  });
}
function dimension(value: unknown, name: string, max = 6000): number {
  const result =
    typeof value === 'string' && /^\d+(?:\.\d{1,3})?$/.test(value)
      ? Number(value)
      : typeof value === 'number'
        ? value
        : NaN;
  if (!Number.isFinite(result) || result <= 0 || result > max)
    throw new Error(`${name} must be greater than 0 and at most ${max}.`);
  return result;
}
export function generateUnit(
  data: WorkspaceData,
  unitId: string,
  manufacturing: Partial<CutlistBuildOptions> = {},
): CutlistPanel[] {
  const item = CUTLIST_ITEMS.find((candidate) => candidate.key === data.item);
  if (!item) throw new Error('Choose a supported unit.');
  const width = dimension(data.width, 'Width');
  const height = dimension(data.height, 'Height');
  const depth = dimension(data.depth, 'Depth', 2000);
  const quantity = dimension(data.quantity, 'Quantity', 100);
  const doors = dimension(data.doors ?? '2', 'Doors', 10);
  if (!Number.isInteger(quantity) || !Number.isInteger(doors))
    throw new Error('Quantity and door count must be whole numbers.');
  let panelSequence = 0;
  const buildOptions: CutlistBuildOptions = {
    ...DEFAULT_CUTLIST_OPTIONS,
    ...manufacturing,
    createPanelId: () => `${unitId}-${panelSequence++}`,
    matchLaminateSides: false,
    doorCount: doors,
    unitVariant:
      data.variant === 'corner' ||
      data.variant === 'frame' ||
      data.variant === 'open'
        ? data.variant
        : 'standard',
    ...(data.variant === 'corner'
      ? {
          cornerLeftWidth: dimension(data.cornerLeftWidth, 'Corner left width'),
          cornerRightWidth: dimension(
            data.cornerRightWidth,
            'Corner right width',
          ),
          cornerReturnDepth: dimension(
            data.cornerReturnDepth,
            'Corner return depth',
            2000,
          ),
          cornerPostWidth: dimension(
            data.cornerPostWidth,
            'Corner post width',
            1000,
          ),
          cornerShutterCount: doors,
        }
      : {}),
    plyThickness: dimension(data.plyThickness ?? '18', 'Plywood thickness', 50),
    innerLaminate: String(data.innerLaminate ?? ''),
    outerLaminate: String(data.outerLaminate ?? ''),
    innerLaminateThickness: dimension(
      data.innerLaminateThickness ?? '0.8',
      'Inner laminate thickness',
      5,
    ),
    outerLaminateThickness: dimension(
      data.outerLaminateThickness ?? '1',
      'Outer laminate thickness',
      5,
    ),
  };
  const doorType =
    data.doorType === 'Glass' || data.doorType === 'PU'
      ? data.doorType
      : 'Laminate';
  const laminateShutters = item.key !== 'wardrobe' || doorType === 'Laminate';
  const options = withUnitFinish(
    buildOptions,
    cutlistUnitFinish(data, laminateShutters),
    laminateShutters,
  );
  const panels =
    item.key === 'wardrobe' && options.unitVariant === 'standard'
      ? generateWardrobePanels(
          item,
          {
            ...wardrobeDefaults(item, options),
            width,
            height,
            depth,
            quantity,
            doors,
            opening: data.opening === 'sliding' ? 'sliding' : 'hinged',
            doorType,
          },
          options,
        )
      : cutlistPanels(item, { width, height, depth }, quantity, options);
  return panels.map((panel, index) => ({
    ...panel,
    id: `${unitId}-${index}`,
    item: String(data.unitName ?? item.label),
  }));
}

/** Manual factory sizes are already finished cut sizes; do not round or deduct them again. */
export function customFactoryPanel(
  data: WorkspaceData,
  id: string,
): CutlistPanel {
  const length = dimension(data.customLength, 'Custom panel length');
  const width = dimension(data.customWidth, 'Custom panel width');
  const quantity = dimension(
    data.customQuantity,
    'Custom panel quantity',
    5000,
  );
  const thickness = dimension(
    data.customThickness,
    'Custom panel thickness',
    50,
  );
  if (!Number.isSafeInteger(quantity))
    throw new Error('Custom panel quantity must be a whole number.');
  const name = String(data.customName ?? '').trim();
  const code = String(data.customCode ?? '').trim();
  if (!name || name.length > 120 || !code || code.length > 60)
    throw new Error(
      'Enter a panel name of at most 120 characters and a code of at most 60 characters.',
    );
  const source = createCutlistPanel(
    CUTLIST_ITEMS.find((item) => item.key === 'individual')!,
    name,
    code,
    length,
    width,
    quantity,
    1,
    {
      createPanelId: () => id,
      plyThickness: thickness,
      includeMachining: false,
      matchLaminateSides: false,
      innerLaminate: String(data.innerLaminate ?? ''),
      outerLaminate: String(data.outerLaminate ?? ''),
      edgeBandingPreset: 'none',
      edgeBandThicknessAffectsCutSize: false,
      panelClearanceRules: {},
    },
    'No edge band',
    'free',
    thickness,
  );
  return resizeFactoryPanel(
    {
      ...source,
      id,
      item: 'Custom panel',
      machining: [],
      hardwareItems: [],
      machiningReviewed: false,
    },
    { length, width, quantity },
  );
}

export function resizeFactoryPanel(
  panel: CutlistPanel,
  patch: Partial<Pick<CutlistPanel, 'length' | 'width' | 'quantity'>>,
): CutlistPanel {
  const updated = { ...panel, ...patch };
  return {
    ...updated,
    machiningReviewed:
      patch.length !== undefined || patch.width !== undefined
        ? false
        : panel.machiningReviewed,
    edgeBanding: {
      L1: { ...panel.edgeBanding.L1, dimension: updated.length },
      L2: { ...panel.edgeBanding.L2, dimension: updated.length },
      W1: { ...panel.edgeBanding.W1, dimension: updated.width },
      W2: { ...panel.edgeBanding.W2, dimension: updated.width },
    },
  };
}
export function boardPlan(
  panels: readonly CutlistPanel[],
  boardKey: string,
  trim: string,
  kerf: string,
) {
  const board = BOARD_SIZES.find((candidate) => candidate.key === boardKey);
  if (!board) throw new Error('Select a supported board size.');
  if (
    panels.length > 1000 ||
    panels.reduce((sum, panel) => sum + panel.quantity, 0) > 5000
  )
    throw new Error(
      'Split this job into production batches of at most 5,000 pieces.',
    );
  for (const panel of panels) {
    dimension(panel.length, 'Panel length');
    dimension(panel.width, 'Panel width');
    dimension(panel.quantity, 'Panel quantity', 5000);
    if (!Number.isInteger(panel.quantity))
      throw new Error('Panel quantity must be a whole number.');
  }
  const allowance = (value: string) => {
    if (!/^\d+(?:\.\d{1,3})?$/.test(value) || Number(value) > 100)
      throw new Error('Trim and kerf must be from 0 to 100 mm.');
    return Number(value);
  };
  const trimMm = allowance(trim);
  const kerfMm = allowance(kerf);
  checkBoardFit(panels, board, trimMm);
  const layouts = optimizeBoardLayout(panels, board, trimMm, kerfMm, true);
  assertBoardCoverage(panels, layouts);
  return { board, layouts };
}
export function serializableData(value: object): WorkspaceData {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === 'number' && !Number.isFinite(item))
        throw new Error('A calculation contains an invalid number.');
      return item;
    }),
  ) as WorkspaceData;
}
export function calculationError(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'issues' in error &&
    Array.isArray(error.issues)
  ) {
    return error.issues
      .map(
        (item: { path?: unknown[]; message?: string }) =>
          `${item.path?.join(' › ') ?? 'Value'}: ${item.message ?? 'Check this value'}`,
      )
      .slice(0, 5)
      .join('\n');
  }
  return error instanceof Error ? error.message : 'Check the entered values.';
}
export const inr = (value: string | number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(value));
