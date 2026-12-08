import type {
  BoqFloor,
  DesignColumnType,
  DesignFootingType,
  DesignBeamType,
  StructuralSettings,
} from './construction-boq';
import { automaticColumnBbs, columnJointDepthMm } from './column-bbs-auto';
import {
  columnTensionLapMm,
  parseColumnBars,
  planColumnRings,
  type ColumnCut,
} from './column-bbs';
import { gradeForMember, type ConcreteMix } from './structural-concrete';
import {
  balancedSpliceGroups,
  solveSpliceLevels,
} from './column-splice-solver';

export type ColumnStageIssue = {
  code: string;
  severity: 'error' | 'warning' | 'info';
  stage: string;
  column: string;
  field: string;
  message: string;
  lapFit?: ColumnLapFit;
};
type ColumnLapFit = {
  stage: string;
  lapMm: number;
  requiredMm: number;
  availableMm: number;
};
export type ColumnStageSplice = {
  stage: string;
  column: string;
  batch: number;
  group: number;
  startMm: number;
  endMm: number;
  areaPercent: number;
  method: 'overlap' | 'coupler';
};
export const columnStageName = (column: DesignColumnType) =>
  column.stage || 'Foundation';
const canonical = (label: string) =>
  label
    .toLowerCase()
    .replace(/\s/g, '')
    .replace(/^([a-z]+)(\d+)-\1(\d+)$/, '$1$2-$3');
const signature = (column: DesignColumnType) => {
  const counts = new Map<number, number>();
  for (const bar of parseColumnBars(column.bars))
    counts.set(bar.dia, (counts.get(bar.dia) ?? 0) + bar.count);
  return [...counts]
    .sort(([a], [b]) => a - b)
    .map(([dia, count]) => `${dia}:${count}`)
    .join(',');
};

export type ColumnStageInput = {
  columns: DesignColumnType[];
  floors: BoqFloor[];
  footings: DesignFootingType[];
  beams: DesignBeamType[];
  settings: StructuralSettings;
  concreteMix: ConcreteMix;
  steelGrade?: string | null | undefined;
  stockMm: number;
  cutLossMm: number;
};
export function stageColumnAutomatic(
  input: Omit<ColumnStageInput, 'stockMm' | 'cutLossMm'>,
  column: DesignColumnType,
) {
  const index = input.floors.findIndex(
    (f) => f.name === columnStageName(column),
  );
  const auto = automaticColumnBbs({
    ...input,
    column,
    bars: parseColumnBars(column.bars),
    floorCount: Math.max(1, index + 1),
  });
  if (columnStageName(column) === 'Foundation') {
    auto.defaults.jointDepthMm = Math.round(
      input.settings.plinthBeamDepthIn * 25.4,
    );
    auto.resolved.jointDepthMm =
      column.bbs?.jointDepthMm ?? auto.defaults.jointDepthMm;
  }
  auto.defaults.roofProjectionMm =
    index >= 0 && index === input.floors.length - 1 ? 1067 : 0;
  auto.resolved.roofProjectionMm =
    column.bbs?.roofProjectionMm ?? auto.defaults.roofProjectionMm;
  return auto;
}
export const BOQ_COLUMN_STOCK_MM = 12000;
const columnCutKeyPattern = /^B[12]-(?:G\d+|A[12]|R2?|X):\d+$/;

export function columnCutKey(cut: ColumnCut, column: DesignColumnType) {
  const prefix = `${columnStageName(column)}:${column.label}-`;
  if (!cut.mark.startsWith(prefix)) return '';
  const key = `${cut.mark.slice(prefix.length)}:${cut.diameter}`;
  return columnCutKeyPattern.test(key) ? key : '';
}

export function normalizeColumnCutOverrides(raw: unknown) {
  const overrides: NonNullable<DesignColumnType['cutOverrides']> = {};
  if (!raw || typeof raw !== 'object') return overrides;
  for (const [key, value] of Object.entries(raw).slice(0, 200)) {
    if (!columnCutKeyPattern.test(key) || !value || typeof value !== 'object')
      continue;
    const { count, lengthMm } = value as Record<string, unknown>;
    const override: { count?: number; lengthMm?: number } = {};
    if (
      typeof count === 'number' &&
      Number.isInteger(count) &&
      count >= 0 &&
      count <= 1_000_000_000
    )
      override.count = count;
    if (
      typeof lengthMm === 'number' &&
      Number.isFinite(lengthMm) &&
      lengthMm > 0 &&
      lengthMm <= BOQ_COLUMN_STOCK_MM
    )
      override.lengthMm = lengthMm;
    if (Object.keys(override).length) overrides[key] = override;
  }
  return overrides;
}

/** Concrete starts at the footing/pedestal top. Starter steel starts at the mesh. */
function footingHeightMm(footing: DesignFootingType | undefined) {
  if (!footing) return 0;
  return (
    (footing.thicknessIn +
      (footing.geometry === 'stepped' ? footing.stepThicknessIn : 0)) *
      25.4 +
    (footing.pedestal ? footing.pedestalHeightFeet * 304.8 : 0)
  );
}

export function stageColumnHeightMm(
  input: Omit<ColumnStageInput, 'stockMm' | 'cutLossMm'>,
  column: DesignColumnType,
  auto = stageColumnAutomatic(input, column),
) {
  if (column.heightFeet !== undefined) return column.heightFeet * 304.8;
  const stage = columnStageName(column);
  if (stage !== 'Foundation')
    return (
      (input.floors.find((floor) => floor.name === stage)?.heightFeet ?? 0) *
      304.8
    );
  return (
    (auto.resolved.footingBottomDepthMm ?? 0) +
    input.settings.plinthHeightFeet * 304.8 -
    footingHeightMm(auto.footing)
  );
}

const groupsFor = (column: DesignColumnType) =>
  balancedSpliceGroups(parseColumnBars(column.bars));
// IS 13920:2016 7.3.2.2, Amendment 1.
const COUPLER_SECTION_SPACING_MM = 300;

type BoundaryPlan = {
  error?: string;
  method?: 'overlap' | 'coupler';
  extra?: number;
  estimated?: boolean;
  estimateReason?: string;
  estimateFit?: ColumnLapFit;
  rangeLow?: number;
  rangeHigh?: number;
  laps?: {
    start: number;
    end: number;
    group: ReturnType<typeof groupsFor>['groups'][number];
  }[];
};
/** The same boundary function is used for the lower starters and upper bars.
 * Different columns/batches use opposite ends of the available slack. Never
 * move a lap outside the allowed zone just to make column elevations differ. */
function boundary(
  input: ColumnStageInput,
  lower: DesignColumnType,
  upper: DesignColumnType | undefined,
  floorIndex: number,
  batch: number,
  quantityEstimate = false,
  useChain = true,
  overlapGroup?: number,
): BoundaryPlan {
  const floor = input.floors[floorIndex];
  if (!floor) return { error: 'Floor height is missing from Floor Setup.' };
  if (
    upper &&
    (lower.count !== upper.count || signature(lower) !== signature(upper))
  )
    return {
      error:
        'Adjacent stages have different column counts or main bars. Enter the engineer-approved transition/coupler BBS before calculating this connection.',
    };
  if (lower.terminates && upper)
    return {
      error:
        'The lower-stage column is marked as terminated but this stage continues it.',
    };
  const joint =
    upper?.bbs?.jointDepthMm ??
    columnJointDepthMm(input.beams, input.settings, floorIndex);
  const clear = (upper?.heightFeet ?? floor.heightFeet) * 304.8 - joint;
  const { groups, total, bars } = groupsFor(lower);
  if (lower.bbs?.spliceMethod === 'coupler') {
    const extra = lower.bbs.couplerExtraMm;
    if (
      !lower.bbs.couplerSpecification?.trim() ||
      extra === undefined ||
      !(extra >= 0)
    )
      return {
        error:
          'Coupler selected: enter the IS 16172 coupler specification and manufacturer cut allowance per end (enter 0 if none).',
      };
    const barCount = bars.reduce((sum, bar) => sum + bar.count, 0);
    if (
      !barCount ||
      groups.some(
        (group) =>
          group.bars.reduce((sum, bar) => sum + bar.count, 0) > barCount / 2,
      )
    )
      return {
        error:
          'Coupler selected: each connection group may contain at most half of the longitudinal bars.',
      };
    const confirmedLevels = lower.bbs.couplerLevelsMm;
    const legacyLevel = lower.bbs.couplerLevelMm;
    const levels =
      confirmedLevels ??
      (quantityEstimate && legacyLevel !== undefined
        ? groups.map(
            (_, index) => legacyLevel + index * COUPLER_SECTION_SPACING_MM,
          )
        : []);
    if (
      levels.length !== groups.length ||
      levels.some(
        (level, index) =>
          !Number.isInteger(level) ||
          level <= 0 ||
          level >= clear ||
          (index > 0 &&
            level - levels[index - 1]! < COUPLER_SECTION_SPACING_MM),
      )
    )
      return {
        error:
          'Coupler selected: provide one level per bar group inside the clear storey height, at least 300 mm apart in ascending order.',
      };
    return {
      method: 'coupler' as const,
      extra,
      estimated: !confirmedLevels,
      rangeLow: levels[0]!,
      rangeHigh: levels[0]!,
      laps: groups.map((group, index) => ({
        start: levels[index]!,
        end: levels[index]!,
        group,
      })),
    };
  }
  const fy = Number(input.steelGrade?.match(/\d+/)?.[0] ?? 0);
  const maxDia = Math.max(0, ...bars.map((b) => b.dia));
  const lap = Math.max(
    columnTensionLapMm(
      maxDia,
      gradeForMember(input.concreteMix, 'Column'),
      fy,
      (input.settings.coverColumnMm || input.settings.coverMm) +
        Math.min(lower.tieDia, upper?.tieDia ?? lower.tieDia),
      Math.max(
        lower.bbs?.lapConditionFactor ?? 1,
        upper?.bbs?.lapConditionFactor ?? 1,
      ),
    ) ?? input.settings.lapDiameters * maxDia,
    lower.bbs?.lapMm ?? 0,
    upper?.bbs?.lapMm ?? 0,
  );
  const effectiveDepth = Math.max(
    stageColumnAutomatic(input, lower).resolved.effectiveDepthMm ?? 0,
    upper
      ? (stageColumnAutomatic(input, upper).resolved.effectiveDepthMm ?? 0)
      : 0,
  );
  const overallDepth =
    Math.max(
      lower.widthIn,
      lower.depthIn,
      upper?.widthIn ?? 0,
      upper?.depthIn ?? 0,
    ) * 25.4;
  if (!(effectiveDepth > 0 && effectiveDepth < overallDepth))
    return {
      error:
        'Confirm the column effective depth d (overall depth minus cover to the longitudinal bar centre). The 2d exclusion uses effective depth, not overall depth.',
    };
  const margin = Math.max(clear / 4, 2 * effectiveDepth);
  const low = margin,
    high = clear - margin;
  const placedGroups =
    overlapGroup === undefined
      ? groups
      : groups.slice(overlapGroup, overlapGroup + 1);
  const gap = Math.ceil(1.3 * lap);
  const envelope = lap + Math.max(0, placedGroups.length - 1) * gap;
  if (
    !bars.length ||
    bars.some((b) => b.dia > 32) ||
    groups.some((g) => g.area > total / 2)
  )
    return {
      error:
        'Overlap selected: check bar diameter and grouping. No more than 50% of steel area may lap at one section; automatic overlap is limited to bars up to 32 mm. Enter revised structural detailing.',
    };
  if (!(lap > 0 && clear > 0))
    return { error: 'Enter a positive storey clear height and lap length.' };
  const fitMessage =
    overlapGroup === undefined
      ? `${floor.name}: overlap selected: ${lap} mm per bar; staggered laps need a combined zone of ${Math.ceil(envelope)} mm for ${groups.length} groups (centre separation ${gap} mm), but only ${Math.max(0, Math.floor(high - low))} mm is available after central-half and 2d checks (effective d = ${Math.round(effectiveDepth)} mm).`
      : `${floor.name}: one lap needs ${lap} mm, with ${Math.max(0, Math.floor(high - low))} mm available.`;
  if (high - low < envelope) {
    if (!quantityEstimate)
      return {
        error:
          fitMessage +
          ' Revise the overlap schedule; no couplers are included.',
      };
    // BOQ budgeting must not drop all longitudinal steel when placement fails.
    // Keep formula-derived lap/stagger allowances separate from valid splices.
    // Start the allowance at a quarter clear-storey height; it may project
    // outside a permitted zone and is never issued as a fabrication layout.
    const allowanceStart = Math.ceil(clear / 4);
    return {
      method: 'overlap' as const,
      extra: 0,
      estimated: true,
      estimateFit: {
        stage: floor.name,
        lapMm: lap,
        requiredMm: Math.ceil(envelope),
        availableMm: Math.max(0, Math.floor(high - low)),
      },
      estimateReason:
        fitMessage +
        ' BOQ includes main-steel length and stock-rod allowances using quarter-storey starter allowance, formula lap and 1.3× lap staggering. Splice positions remain unresolved; these are quantity allowances, not a fabrication schedule. No couplers are included.',
      laps: groups.map((group, index) => ({
        start: allowanceStart + index * gap,
        end: allowanceStart + index * gap + lap,
        group,
      })),
    };
  }
  const phase =
    ([...canonical(lower.label)].reduce((n, c) => n + c.charCodeAt(0), 0) +
      batch) %
    2;
  const chainLevel = useChain
    ? solveColumnChain(input, lower, batch)?.get(lower)
    : undefined;
  const start =
    chainLevel ?? (phase ? Math.floor(high - envelope) : Math.ceil(low));
  const laps = placedGroups.map((g, index) => ({
    start: start + index * gap,
    end: start + index * gap + lap,
    group: g,
  }));
  if (laps.some((l) => l.start < low || l.end > high))
    return {
      error:
        'Rounded splice positions do not fit the permitted zone; approved detailing is required.',
    };
  return {
    laps,
    method: 'overlap' as const,
    extra: 0,
    rangeLow: Math.ceil(low),
    rangeHigh: Math.floor(high - envelope),
  };
}

/** Solve every entered lift together. Bounds cover all integer splice levels,
 * stock length, anchorage and each floor's clear zone. Both sides of a shared
 * connection call this same deterministic solver. No extra floors are created. */
function solveColumnChain(
  input: ColumnStageInput,
  target: DesignColumnType,
  batch: number,
) {
  const stages = ['Foundation', ...input.floors.map((f) => f.name)];
  const chain: DesignColumnType[] = [];
  for (const stage of stages) {
    const matches = input.columns.filter(
      (c) =>
        columnStageName(c) === stage &&
        canonical(c.label) === canonical(target.label),
    );
    if (matches.length !== 1) break;
    const current = matches[0]!;
    if (
      signature(current) !== signature(target) ||
      current.count !== target.count
    )
      return undefined;
    chain.push(current);
    if (current.terminates) break;
  }
  if (!chain.includes(target)) return undefined;
  const connections: BoundaryPlan[] = [];
  for (const [index, col] of chain.entries()) {
    const continues =
      index === 0 || (index < input.floors.length && !col.terminates);
    if (!continues) break;
    const spec = boundary(
      input,
      col,
      chain[index + 1],
      index,
      batch,
      false,
      false,
    );
    if (
      spec.error ||
      spec.rangeLow === undefined ||
      spec.rangeHigh === undefined ||
      !spec.laps?.length
    )
      return undefined;
    connections.push(spec);
  }
  if (!connections.length) return undefined;
  const available = input.stockMm - input.cutLossMm;
  const ranges = connections.map((c) => ({
    low: c.rangeLow!,
    high: c.rangeHigh!,
  }));
  const links: { minDelta: number; maxDelta: number }[] = [];
  for (const [index, col] of chain.entries()) {
    const automatic = stageColumnAutomatic(input, col);
    const auto = automatic.resolved;
    const incoming = connections[index - 1],
      outgoing = connections[index];
    const groups = groupsFor(col).groups;
    const terminal = !outgoing;
    const height =
      stageColumnHeightMm(input, col, automatic) +
      (index === 0
        ? footingHeightMm(automatic.footing) - (auto.meshOffsetMm ?? NaN)
        : 0);
    const anchor =
      index === 0
        ? auto.baseExtraMm
        : terminal
          ? Math.max(auto.roofExtraMm ?? 0, auto.roofProjectionMm ?? 0)
          : 0;
    if (!Number.isFinite(height) || anchor === undefined || !(available > 0))
      return undefined;
    let minDelta = -Infinity,
      maxDelta = Infinity;
    for (let group = 0; group < groups.length; group++) {
      const outgoingOffset = outgoing
        ? outgoing.laps![group]!.end - outgoing.laps![0]!.start
        : 0;
      const incomingOffset = incoming
        ? incoming.laps![group]!.start - incoming.laps![0]!.start
        : 0;
      const offset =
        height +
        anchor +
        (outgoing?.extra ?? 0) +
        (incoming?.extra ?? 0) +
        outgoingOffset -
        incomingOffset;
      minDelta = Math.max(minDelta, Math.ceil(1 - offset));
      maxDelta = Math.min(maxDelta, Math.floor(available - offset));
    }
    if (index === 0) {
      ranges[0]!.low = Math.max(ranges[0]!.low, minDelta);
      ranges[0]!.high = Math.min(ranges[0]!.high, maxDelta);
    } else if (terminal) {
      ranges[index - 1]!.low = Math.max(ranges[index - 1]!.low, -maxDelta);
      ranges[index - 1]!.high = Math.min(ranges[index - 1]!.high, -minDelta);
    } else links.push({ minDelta, maxDelta });
  }
  const phase =
    ([...canonical(target.label)].reduce((n, c) => n + c.charCodeAt(0), 0) +
      batch) %
    2;
  const levels = solveSpliceLevels(ranges, links, Boolean(phase));
  return levels
    ? new Map(chain.slice(0, levels.length).map((c, i) => [c, levels[i]!]))
    : undefined;
}

function planAlternateColumnLaps(
  input: ColumnStageInput,
  column: DesignColumnType,
):
  | {
      cuts: ColumnCut[];
      splices: ColumnStageSplice[];
      incomingLaps: { floor: number; start: number; end: number }[];
    }
  | { error: string }
  | undefined {
  const related = input.columns.filter(
    (c) => canonical(c.label) === canonical(column.label),
  );
  const foundation = related.find((c) => columnStageName(c) === 'Foundation');
  if (!foundation?.bbs?.alternateLapFloors) return undefined;

  const { groups, total } = groupsFor(foundation);
  if (groups.length !== 2 || groups.some((g) => g.area > total / 2))
    return {
      error:
        'Alternating floors requires two groups of no more than 50% steel area each.',
    };
  if (!(Number(input.steelGrade?.match(/\d+/)?.[0]) > 0))
    return {
      error: 'Set the package steel grade to calculate alternating laps.',
    };

  const stock = input.stockMm - input.cutLossMm;
  const baseDetail = stageColumnAutomatic(input, foundation);
  const foundationHeight = stageColumnHeightMm(input, foundation, baseDetail);
  const mesh = baseDetail.resolved.meshOffsetMm;
  const baseExtra = baseDetail.resolved.baseExtraMm;
  const meshToPlinth =
    foundationHeight + footingHeightMm(baseDetail.footing) - (mesh ?? NaN);
  if (
    baseDetail.invalid ||
    !baseDetail.footing ||
    !(foundationHeight > 0) ||
    !(meshToPlinth > 0) ||
    baseExtra === undefined
  )
    return {
      error: 'Confirm the footing and starter dimensions for alternating laps.',
    };
  const starterLevel = -meshToPlinth - baseExtra;

  const overlaps: {
    floor: string;
    base: number;
    low: number;
    high: number;
    length: number;
  }[] = [];
  let lower = foundation;
  let base = 0;
  for (const [i, floor] of input.floors.entries()) {
    const matching = related.filter((c) => columnStageName(c) === floor.name);
    const upper = matching[0];
    if (lower.terminates && !upper) break;
    if (matching.length !== 1 || !upper || !upper.count)
      return {
        error: `Enter the matching column in ${floor.name} to calculate alternating laps.`,
      };
    const height = stageColumnHeightMm(input, upper);
    if (!(height > 0))
      return { error: `Enter the column height in ${floor.name}.` };
    if (upper.widthIn !== lower.widthIn || upper.depthIn !== lower.depthIn)
      return {
        error: `${floor.name}: a section change needs a drawn detail for continuing bars.`,
      };
    if (lower.bbs?.spliceMethod === 'coupler')
      return {
        error: `${floor.name} is configured for couplers. Alternating floors uses overlap connections.`,
      };
    const spec = boundary(input, lower, upper, i, 0, false, false, i % 2);
    const lap = spec.laps?.[0];
    if (
      spec.error ||
      !lap ||
      spec.rangeLow === undefined ||
      spec.rangeHigh === undefined
    )
      return {
        error:
          spec.error ??
          `${floor.name}: the selected lap group has no eligible position.`,
      };
    const length = lap.end - lap.start;
    const low = Math.ceil(base + spec.rangeLow);
    const high = Math.floor(base + spec.rangeHigh);
    overlaps.push({ floor: floor.name, base, low, high, length });
    lower = upper;
    base += height;
  }
  if (!overlaps.length || related.length !== overlaps.length + 1)
    return {
      error: 'Check which floors this alternating column continues through.',
    };
  const finalDetail = stageColumnAutomatic(input, lower).resolved;
  const roofEnd =
    base +
    Math.max(finalDetail.roofExtraMm ?? 0, finalDetail.roofProjectionMm ?? 0);

  // Lower-bound constraints on absolute lap starts. Consecutive splices must
  // be staggered; every other splice belongs to the same piece of steel.
  const edges: { from: number; to: number; by: number }[] = [];
  for (const [i, lap] of overlaps.entries()) {
    const previous = overlaps[i - 1];
    if (previous)
      edges.push({
        from: i - 1,
        to: i,
        by: Math.ceil(
          1.3 * Math.max(previous.length, lap.length) +
            (previous.length - lap.length) / 2,
        ),
      });
    if (i < 2)
      lap.high = Math.min(
        lap.high,
        Math.floor(starterLevel + stock - lap.length),
      );
    else edges.push({ from: i, to: i - 2, by: Math.ceil(lap.length - stock) });
    if (i + 2 >= overlaps.length)
      lap.low = Math.max(lap.low, Math.ceil(roofEnd - stock));
  }
  const stockError = {
    error:
      'Alternating laps and anchorage cannot fit the available stock lengths in the entered storeys.',
  };
  if (overlaps.length === 1 && roofEnd - starterLevel > stock)
    return stockError;
  for (let pass = 0; pass < overlaps.length; pass++) {
    let moved = false;
    for (const { from, to, by } of edges) {
      const candidate = overlaps[from]!.low + by;
      if (candidate <= overlaps[to]!.low) continue;
      overlaps[to]!.low = candidate;
      moved = true;
    }
    if (!moved) break;
    if (pass === overlaps.length - 1) return stockError;
  }
  if (overlaps.some((lap) => lap.low > lap.high)) return stockError;

  const stage = columnStageName(column);
  const stageIndex =
    stage === 'Foundation'
      ? 0
      : overlaps.findIndex((lap) => lap.floor === stage) + 1;
  const cuts: ColumnCut[] = [];
  const splices: ColumnStageSplice[] = [];
  for (const [groupIndex, group] of groups.entries()) {
    let start = starterLevel;
    let beginsAt = 0;
    for (let i = groupIndex; i <= overlaps.length + 1; i += 2) {
      const overlap = overlaps[i];
      if (beginsAt === stageIndex) {
        const lengthMm = Math.ceil(
          (overlap ? overlap.low + overlap.length : roofEnd) - start,
        );
        if (!(lengthMm > 0 && lengthMm <= stock)) return stockError;
        for (const bar of group.bars)
          cuts.push({
            stage: stageIndex,
            diameter: bar.dia,
            lengthMm,
            count: bar.count * column.count,
            mark: `${stage}:${column.label}-B1-A${groupIndex + 1}`,
            continuation: {
              floor: overlap?.floor ?? columnStageName(lower),
              lap: Boolean(overlap),
            },
          });
        if (overlap)
          splices.push({
            stage: overlap.floor,
            column: column.label,
            batch: 1,
            group: groupIndex + 1,
            startMm: overlap.low - overlap.base,
            endMm: overlap.low - overlap.base + overlap.length,
            areaPercent: (group.area / total) * 100,
            method: 'overlap',
          });
      }
      if (!overlap) break;
      start = overlap.low;
      beginsAt = i + 1;
    }
  }
  const incoming = overlaps[stageIndex - 1];
  const incomingLaps = incoming
    ? [
        {
          floor: 0,
          start: incoming.low - incoming.base,
          end: incoming.low - incoming.base + incoming.length,
        },
      ]
    : [];
  return { cuts, splices, incomingLaps };
}

export function planColumnStage(
  input: ColumnStageInput,
  column: DesignColumnType,
  options: { quantityEstimate?: boolean } = {},
) {
  const stage = columnStageName(column),
    isFoundation = stage === 'Foundation';
  const floorIndex = input.floors.findIndex((f) => f.name === stage);
  const stageIndex = isFoundation ? 0 : floorIndex + 1;
  const issues: ColumnStageIssue[] = [];
  const issue = (
    code: string,
    severity: ColumnStageIssue['severity'],
    field: string,
    message: string,
    target = stage,
    lapFit?: ColumnLapFit,
  ) =>
    issues.push({
      code,
      severity,
      field,
      message,
      stage: target,
      column: column.label,
      ...(lapFit ? { lapFit } : {}),
    });
  const auto = stageColumnAutomatic(input, column);
  const bars = parseColumnBars(column.bars);
  if (!column.count)
    issue(
      'column_count',
      'error',
      'quantity',
      'Enter the number of columns for this stage.',
    );
  if (!bars.length)
    issue('main_bars', 'error', 'bars', 'Enter the main bars for this stage.');
  if (!input.steelGrade)
    issue(
      'steel_grade',
      'warning',
      'steel',
      'Steel grade is missing from the quotation/package. The current calculation uses a provisional multiplier.',
    );
  const find = (name: string) =>
    input.columns.filter(
      (c) =>
        columnStageName(c) === name &&
        canonical(c.label) === canonical(column.label),
    );
  if (find(stage).length > 1)
    issue(
      'duplicate_column',
      'error',
      'label',
      'This column reference occurs more than once in the same stage. Use unique references.',
    );
  const previousStage =
    floorIndex === 0 ? 'Foundation' : input.floors[floorIndex - 1]?.name;
  const previous = previousStage ? find(previousStage) : [];
  const nextIndex = isFoundation ? 0 : floorIndex + 1;
  const nextStage = input.floors[nextIndex]?.name;
  const next = nextStage ? find(nextStage) : [];
  const continues = isFoundation || (Boolean(nextStage) && !column.terminates);
  if (!isFoundation && floorIndex < 0)
    issue(
      'floor_missing',
      'error',
      'stage',
      'This floor is no longer present in Floor Setup. Reassign this column entry.',
    );
  if (!isFoundation && previous.length !== 1)
    issue(
      'previous_stage',
      'error',
      'previous',
      'Enter or uniquely identify the matching column in the previous stage.',
      previousStage ?? 'Foundation',
    );
  if (column.terminates && next.length)
    issue(
      'continuation_conflict',
      'error',
      'drawing',
      'This column is marked as terminated, but a matching entry continues in the next stage.',
    );
  if (next.length > 1)
    issue(
      'next_stage',
      'error',
      'next',
      'More than one matching column exists in the next stage.',
      nextStage,
    );
  if (continues && !next.length)
    issue(
      'future_entry',
      'info',
      'next',
      `Starter projection uses the current bar profile until ${nextStage ?? 'the next floor'} is entered. No concrete or column quantity is created for that floor.`,
    );
  const mesh = auto.resolved.meshOffsetMm;
  const footing = auto.footing;
  const heightMm = stageColumnHeightMm(input, column, auto);
  const meshToPlinth =
    mesh === undefined ? undefined : heightMm + footingHeightMm(footing) - mesh;
  if (
    isFoundation &&
    (!footing ||
      auto.invalid ||
      !(heightMm > 0) ||
      meshToPlinth === undefined ||
      !(meshToPlinth > 0))
  )
    issue(
      'foundation_levels',
      'error',
      'footing',
      'Link one footing and confirm its depth, mesh level and plinth height. Foundation concrete ends at plinth.',
    );
  const notes = [
    `${column.label}: ${stage}; ${column.count} columns; concrete height ${(heightMm / 304.8).toFixed(3)} ft.`,
    ...(isFoundation
      ? [
          'Concrete: top of footing/pedestal to plinth only. Starter projections above plinth are steel, not additional foundation concrete.',
        ]
      : column.heightFeet === undefined
        ? ['Height inherited from this floor in Floor Setup.']
        : []),
  ];
  for (const note of auto.notes) {
    if (!isFoundation && /footing|mesh|anchorage/i.test(note)) continue;
    issue('assumption', 'info', 'drawing', note);
  }
  if (isFoundation && footing?.type === 'isolated') {
    const linkedCount = input.columns
      .filter(
        (c) =>
          columnStageName(c) === 'Foundation' &&
          stageColumnAutomatic(input, c).footing?.label === footing.label,
      )
      .reduce((n, c) => n + c.count, 0);
    if (linkedCount !== footing.count)
      issue(
        'footing_column_count',
        'warning',
        'quantity',
        `${footing.label} contains ${footing.count} isolated pads, but ${linkedCount} Foundation columns are linked. Confirm the quantity or enter the remaining column types.`,
      );
  }
  notes.push(
    `M${gradeForMember(input.concreteMix, 'Column')} / ${input.steelGrade ?? 'steel grade missing'}; ${column.bbs?.spliceMethod === 'coupler' && continues ? 'outgoing mechanical coupler; no overlap steel at this connection' : `overlap selected; minimum lap ${auto.resolved.lapMm ?? 'pending'} mm`}.`,
  );
  if (isFoundation && meshToPlinth !== undefined)
    notes.push(`Mesh to plinth ${Math.round(meshToPlinth)} mm.`);
  if (!continues)
    notes.push(
      `Final roof: no outgoing lap or extra storey. End allowance ${Math.max(auto.resolved.roofExtraMm ?? 0, auto.resolved.roofProjectionMm ?? 0)} mm above slab = max(roof projection, anchorage allowance); projection alone does not approve anchorage detailing. Incoming laps from the previous stage still apply.`,
    );
  const cuts: ColumnCut[] = [];
  const mainNotes: string[] = [];
  const splices: ColumnStageSplice[] = [];
  const alternate = planAlternateColumnLaps(input, column);
  const alternatePlan =
    alternate && 'cuts' in alternate ? alternate : undefined;
  const alternateError =
    alternate && 'error' in alternate ? alternate.error : undefined;
  if (alternateError)
    issue(
      'alternate_lap_unresolved',
      options.quantityEstimate ? 'info' : 'error',
      'splice',
      alternateError,
    );
  if (alternatePlan && !issues.some((i) => i.severity === 'error')) {
    cuts.push(...alternatePlan.cuts);
    splices.push(...alternatePlan.splices);
  }
  const available = input.stockMm - input.cutLossMm;
  const batches =
    !alternatePlan && column.count > 1
      ? [Math.ceil(column.count / 2), Math.floor(column.count / 2)]
      : [column.count];
  for (const [batch, count] of batches.entries()) {
    const incoming =
      !alternatePlan && !isFoundation && previous.length === 1
        ? boundary(
            input,
            previous[0]!,
            column,
            floorIndex,
            batch,
            options.quantityEstimate,
          )
        : undefined;
    const outgoing =
      !alternatePlan && continues
        ? boundary(
            input,
            column,
            next[0],
            nextIndex,
            batch,
            options.quantityEstimate,
          )
        : undefined;
    if (incoming?.error)
      issue('incoming_lap', 'error', 'splice', incoming.error);
    if (outgoing?.error)
      issue('outgoing_lap', 'error', 'splice', outgoing.error);
    for (const [direction, connection] of [
      ['incoming', incoming],
      ['outgoing', outgoing],
    ] as const)
      if (connection?.estimateReason)
        issue(
          `${direction}_lap_estimate`,
          'info',
          'splice',
          connection.estimateReason,
          stage,
          connection.estimateFit,
        );
    const estimated = Boolean(
      alternateError || incoming?.estimated || outgoing?.estimated,
    );
    const groupData = groupsFor(column);
    const groups = groupData.groups;
    if (!alternateError && !outgoing?.estimated)
      outgoing?.laps?.forEach((lap, gi) =>
        splices.push({
          stage: nextStage!,
          column: column.label,
          batch: batch + 1,
          group: gi + 1,
          startMm: lap.start,
          endMm: lap.end,
          areaPercent: groupData.total
            ? (lap.group.area / groupData.total) * 100
            : 0,
          method: outgoing.method!,
        }),
      );
    if (!alternatePlan && !issues.some((i) => i.severity === 'error')) {
      const planned: ColumnCut[] = [];
      for (const [gi, group] of groups.entries()) {
        const start = isFoundation ? 0 : incoming?.laps?.[gi]?.start;
        const end = continues ? outgoing?.laps?.[gi]?.end : 0;
        const anchorage = isFoundation
          ? auto.resolved.baseExtraMm
          : continues
            ? 0
            : Math.max(
                auto.resolved.roofExtraMm ?? 0,
                auto.resolved.roofProjectionMm ?? 0,
              );
        if (
          start === undefined ||
          end === undefined ||
          anchorage === undefined
        ) {
          issue(
            'anchorage',
            'error',
            'drawing',
            'Required anchorage or starter/lap level is unresolved.',
          );
          break;
        }
        const lengthMm = Math.ceil(
          (isFoundation ? meshToPlinth! : heightMm) -
            start +
            end +
            anchorage +
            (incoming?.extra ?? 0) +
            (outgoing?.extra ?? 0),
        );
        if (!(lengthMm > 0 && lengthMm <= available)) {
          issue(
            'stock_length',
            'error',
            'stock',
            'The required piece exceeds supplier stock. An approved splice/coupler detail is required.',
          );
          break;
        }
        for (const bar of group.bars)
          planned.push({
            stage: stageIndex,
            diameter: bar.dia,
            lengthMm,
            count: bar.count * count,
            mark: `${stage}:${column.label}-B${batch + 1}-G${gi + 1}`,
            ...(estimated ? { estimated: true } : {}),
          });
        if (estimated)
          mainNotes.push(
            `${column.label} batch ${batch + 1}, group ${gi + 1}: BOQ allowance ${group.bars.map((b) => `${b.count * count} pcs Ø${b.dia}`).join(' + ')} × ${lengthMm} mm, including splice and anchorage allowances. No splice elevations are issued by this estimate.`,
          );
        else
          mainNotes.push(
            `${column.label} batch ${batch + 1}, group ${gi + 1}: ${group.bars.map((b) => `${b.count * count} pcs Ø${b.dia}`).join(' + ')} × ${lengthMm} mm${outgoing?.laps ? `; project to ${nextStage} ${outgoing.method === 'coupler' ? 'coupler level' : 'overlap'} ${Math.round(outgoing.laps[gi]!.start)}–${Math.round(outgoing.laps[gi]!.end)} mm above its base` : ''}${incoming?.laps ? `; starts at ${Math.round(incoming.laps[gi]!.start)} mm above ${stage} base; incoming ${incoming.method}` : ''}.`,
          );
      }
      if (!issues.some((i) => i.severity === 'error')) cuts.push(...planned);
    }
    if (
      bars.length &&
      heightMm > 0 &&
      count > 0 &&
      !issues.some((issue) => issue.code === 'foundation_levels') &&
      (isFoundation || Boolean(alternatePlan || incoming?.laps))
    ) {
      const rings = planColumnRings(
        {
          mark: `${stage}:${column.label}-B${batch + 1}`,
          count,
          bars,
          floors: [
            {
              heightMm,
              jointDepthMm: auto.resolved.jointDepthMm ?? 0,
            },
          ],
          meshToPlinthMm: 0,
          concreteToPlinthMm: 0,
          widthMm: column.widthIn * 25.4,
          depthMm: column.depthIn * 25.4,
          coverMm: input.settings.coverColumnMm || input.settings.coverMm,
          ringDia: column.tieDia,
          ringSpacingMm: column.tieSpacingIn * 25.4,
          ringsPerLevel: column.ringsPerLevel,
          enteredRingSpacing: true,
          lapMm: auto.resolved.lapMm ?? 0,
          stockMm: input.stockMm,
          cutLossMm: input.cutLossMm,
          bbs: auto.resolved,
        },
        alternatePlan?.incomingLaps ??
          (incoming?.method === 'overlap' &&
          !incoming.estimated &&
          !alternateError
            ? incoming.laps
            : undefined
          )?.map((l) => ({
            floor: 0,
            start: l.start,
            end: l.end,
          })) ??
          [],
      );
      cuts.push(...rings.cuts.map((c) => ({ ...c, stage: stageIndex })));
      notes.push(...rings.notes.flat());
      if (rings.pending)
        issue(
          'rings',
          'error',
          'rings',
          'Ring or cross-tie dimensions/cutting lengths are incomplete.',
        );
    }
  }
  // A failed connection may never leave a partially counted main-bar batch.
  const mainDias = new Set(bars.map((b) => b.dia));
  const finalCuts = issues.some((i) => i.severity === 'error')
    ? cuts.filter(
        (c) =>
          !mainDias.has(c.diameter) ||
          /-R2?$/.test(c.mark) ||
          c.mark.endsWith('-X'),
      )
    : cuts;
  const unique = [
    ...new Map(
      issues.map((i) => [`${i.code}:${i.stage}:${i.message}`, i]),
    ).values(),
  ];
  return {
    stage,
    columns: column.count,
    heightMm,
    concreteCft:
      heightMm > 0 &&
      (column.heightFeet !== undefined ||
        !issues.some((issue) => issue.code === 'foundation_levels'))
        ? column.count *
          (column.widthIn / 12) *
          (column.depthIn / 12) *
          (heightMm / 304.8)
        : 0,
    cuts: finalCuts.map((cut) => {
      const override = column.cutOverrides?.[columnCutKey(cut, column)];
      if (!override) return cut;
      return {
        ...cut,
        ...(cut.continuation ? { estimated: true } : {}),
        count: override.count ?? cut.count,
        lengthMm:
          override.lengthMm !== undefined && override.lengthMm <= available
            ? override.lengthMm
            : cut.lengthMm,
      };
    }),
    couplers:
      !issues.some((i) => i.severity === 'error') &&
      continues &&
      column.bbs?.spliceMethod === 'coupler'
        ? bars.map((bar) => ({
            diameter: bar.dia,
            quantity: bar.count * column.count,
            specification: column.bbs!.couplerSpecification!,
          }))
        : [],
    notes: issues.some((i) => i.severity === 'error')
      ? [...notes, 'Main steel quantities pending — see the column checks.']
      : [...notes, ...mainNotes],
    splices: issues.some((i) => i.severity === 'error') ? [] : splices,
    issues: unique,
    automatic: auto,
  };
}
