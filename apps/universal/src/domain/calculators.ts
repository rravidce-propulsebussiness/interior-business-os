import { calculateSftEstimate } from '@business-os/core/sft-quotation';
import { generateQuotationBoq } from '@business-os/core/construction-boq';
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
  cutlistPanels,
  generateWardrobePanels,
  optimizeBoardLayout,
  wardrobeDefaults,
  type CutlistPanel,
} from '@business-os/cutlist-engine';
import type { WorkspaceData } from '../data/workspace-types';

export function constructionQuote(data: WorkspaceData) {
  return calculateSftEstimate({
    rows: data.rows,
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
  return generateQuotationBoq({
    details: constructionQuote(data),
    stageColumns: true,
    splitBeamSlab: true,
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
  const options = {
    ...DEFAULT_CUTLIST_OPTIONS,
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
  const panels =
    item.key === 'wardrobe'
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
            doorType:
              data.doorType === 'Glass' || data.doorType === 'PU'
                ? data.doorType
                : 'Laminate',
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
  return {
    board,
    layouts: optimizeBoardLayout(
      panels,
      board,
      allowance(trim),
      allowance(kerf),
      true,
    ),
  };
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
