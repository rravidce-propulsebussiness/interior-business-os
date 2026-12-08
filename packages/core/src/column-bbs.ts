/** Preliminary column takeoff, not an approved structural bar schedule.
 * All dimensions in mm. A physical bar is bought once, in the stage it is
 * first cut; unconsumed lengths carry forward by diameter. */
export type ColumnBbsDetails = {
  /** Method of the connection to the NEXT stage; incoming bars inherit it. */
  spliceMethod?: 'overlap' | 'coupler';
  /** Foundation setting: alternate the two overlap groups in successive floors. */
  alternateLapFloors?: boolean;
  /** Connection levels above the next-stage base, in splice group order. */
  couplerLevelsMm?: number[];
  /** Legacy single-level input, usable for estimating stock only. */
  couplerLevelMm?: number;
  couplerExtraMm?: number;
  couplerSpecification?: string;
  lapConditionFactor?: number;
  effectiveDepthMm?: number;
  footingRef?: string;
  footingBottomDepthMm?: number;
  meshOffsetMm?: number;
  jointDepthMm?: number;
  baseExtraMm?: number;
  roofExtraMm?: number;
  roofProjectionMm?: number;
  lapMm?: number;
  ringCutLengthMm?: number;
  crossTieCount?: number;
  crossTieCutLengthMm?: number;
};

export function normalizeColumnBbs(raw: unknown): ColumnBbsDetails {
  if (!raw || typeof raw !== 'object') return {};
  const row = raw as Record<string, unknown>;
  const result: ColumnBbsDetails = {};
  if (row.spliceMethod === 'overlap' || row.spliceMethod === 'coupler')
    result.spliceMethod = row.spliceMethod;
  if (row.alternateLapFloors === true) result.alternateLapFloors = true;
  if (typeof row.couplerSpecification === 'string')
    result.couplerSpecification = row.couplerSpecification.trim().slice(0, 120);
  if (
    Array.isArray(row.couplerLevelsMm) &&
    row.couplerLevelsMm.length > 0 &&
    row.couplerLevelsMm.every(
      (level: unknown) =>
        typeof level === 'number' &&
        Number.isInteger(level) &&
        level > 0 &&
        level <= 30000,
    )
  )
    result.couplerLevelsMm = [...row.couplerLevelsMm];
  if ([1, 1.4, 2].includes(Number(row.lapConditionFactor)))
    result.lapConditionFactor = Number(row.lapConditionFactor);
  if (typeof row.footingRef === 'string')
    result.footingRef = row.footingRef.slice(0, 40);
  for (const key of [
    'couplerLevelMm',
    'couplerExtraMm',
    'effectiveDepthMm',
    'footingBottomDepthMm',
    'meshOffsetMm',
    'jointDepthMm',
    'baseExtraMm',
    'roofExtraMm',
    'roofProjectionMm',
    'lapMm',
    'ringCutLengthMm',
    'crossTieCount',
    'crossTieCutLengthMm',
  ] as const) {
    const n = row[key];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 30000)
      result[key] =
        key === 'footingBottomDepthMm'
          ? Math.round(n * 1000) / 1000
          : Math.round(n);
  }
  return result;
}

/** Tension development length of deformed bars, IS 456:2000 26.2.1.
 * Ld = diameter × 0.87 fy / (4 × bond). No compression reduction. */
export function columnDevelopmentUnroundedMm(
  diameter: number,
  grade: number,
  fy: number,
) {
  const bond =
    grade >= 40
      ? 1.9
      : ({ 20: 1.2, 25: 1.4, 30: 1.5, 35: 1.7 } as Record<number, number>)[
          grade
        ];
  return bond && fy > 0 && diameter > 0
    ? (diameter * 0.87 * fy) / (4 * bond * 1.6)
    : undefined;
}

export function columnDevelopmentMm(
  diameter: number,
  grade: number,
  fy: number,
) {
  const length = columnDevelopmentUnroundedMm(diameter, grade, fy);
  return length === undefined ? undefined : Math.ceil(length);
}

export function columnLapConditionFactor(
  diameter: number,
  minimumMainBarCoverMm?: number,
  drawingConditionFactor = 1,
) {
  return Math.max(
    minimumMainBarCoverMm !== undefined && minimumMainBarCoverMm < 2 * diameter
      ? 1.4
      : 1,
    [1, 1.4, 2].includes(drawingConditionFactor) ? drawingConditionFactor : 1,
  );
}

/** Flexural tension lap: max(Ld, 30 diameters), IS 456:2000 26.2.5.1. */
export function columnTensionLapMm(
  diameter: number,
  grade: number,
  fy: number,
  minimumMainBarCoverMm?: number,
  drawingConditionFactor = 1,
) {
  const development = columnDevelopmentUnroundedMm(diameter, grade, fy);
  return development === undefined
    ? undefined
    : Math.ceil(
        Math.max(development, 30 * diameter, 200) *
          columnLapConditionFactor(
            diameter,
            minimumMainBarCoverMm,
            drawingConditionFactor,
          ),
      );
}

/** BOQ allowance for additional anchorage beyond embedment already in the
 * vertical cut. No bond credit for bends, no full-Ld double counting. This is
 * an estimate of additional steel, not a resolved bend shape or fit approval. */
export function columnAnchorageExtraMm(
  developmentMm: number,
  availableMm: number,
) {
  return Math.ceil(Math.max(0, developmentMm - Math.max(0, availableMm)));
}

/** Preliminary symmetric rectangular perimeter layout. Extra pairs are placed
 * on the faces with the largest remaining spacing. Each interior pair receives
 * one cross-tie; a drawing count/shape always overrides this estimate. */
export function columnCrossTieFormula(
  widthMm: number,
  depthMm: number,
  coverMm: number,
  ringDia: number,
  bars: { dia: number; count: number }[],
) {
  const total = bars.reduce((n, b) => n + b.count, 0);
  const maxDia = Math.max(0, ...bars.map((b) => b.dia));
  const w = widthMm - 2 * (coverMm + ringDia) - maxDia;
  const d = depthMm - 2 * (coverMm + ringDia) - maxDia;
  if (total < 4 || total % 2 || w <= 0 || d <= 0) return undefined;
  let widthBars = 2,
    depthBars = 2;
  for (let remaining = total - 4; remaining > 0; remaining -= 2) {
    if (w / (widthBars - 1) >= d / (depthBars - 1)) widthBars++;
    else depthBars++;
  }
  const count = widthBars + depthBars - 4;
  const hook = Math.max(8 * ringDia, 75);
  // A single override field represents one standard cut; use the longest
  // required cross-tie as a conservative purchasing allowance for all ties.
  const span = Math.max(widthBars > 2 ? d : 0, depthBars > 2 ? w : 0);
  return {
    count,
    cutLengthMm: count ? Math.ceil(span + 2 * hook) : 0,
    widthBars,
    depthBars,
  };
}

/** Preliminary rectangular ring centreline length; exact mandrel/bend shape
 * remains a drawing override. Shared by procurement and the formula preview. */
export function columnRingFormula(
  widthMm: number,
  depthMm: number,
  coverMm: number,
  ringDia: number,
) {
  const centreW = widthMm - 2 * coverMm - ringDia;
  const centreD = depthMm - 2 * coverMm - ringDia;
  const hookMm = Math.max(8 * ringDia, 75);
  return {
    centreW,
    centreD,
    hookMm,
    cutLengthMm: Math.ceil(2 * (centreW + centreD) + 2 * hookMm),
    valid: centreW > 0 && centreD > 0 && ringDia > 0 && coverMm >= 0,
  };
}

export function parseColumnBars(
  text: string,
): { dia: number; count: number }[] {
  return String(text ?? '')
    .split(/[+,]/)
    .map((part) => /(\d+)\s*(?:no\.?s?)?\s*[-×x*#]\s*(\d+)/i.exec(part.trim()))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ count: Number(match[1]), dia: Number(match[2]) }))
    .filter(
      (bar) =>
        bar.count > 0 && bar.count <= 40 && bar.dia >= 6 && bar.dia <= 40,
    );
}

export type ColumnCut = {
  stage: number;
  diameter: number;
  lengthMm: number;
  count: number;
  mark: string;
  /** Quantity/cost allowance only; not a resolved fabrication cut. */
  estimated?: boolean;
  /** End of an alternating-floor bar, allocated to the stage where it starts. */
  continuation?: { floor: string; lap: boolean };
};
type Bar = { dia: number; count: number };
type Lap = { floor: number; start: number; end: number };
type Floor = { heightMm: number; jointDepthMm: number };
type PlanInput = {
  mark: string;
  count: number;
  bars: Bar[];
  floors: Floor[];
  meshToPlinthMm: number;
  concreteToPlinthMm: number;
  widthMm: number;
  depthMm: number;
  coverMm: number;
  ringDia: number;
  ringSpacingMm: number;
  ringsPerLevel?: 1 | 2 | undefined;
  /** BOQ takeoff follows the entered spacing without automatic confinement zones. */
  enteredRingSpacing?: boolean;
  lapMm: number;
  stockMm: number;
  cutLossMm: number;
  bbs: ColumnBbsDetails;
};

export function planColumnCuts(p: PlanInput) {
  const warnings: string[] = [];
  const cuts: ColumnCut[] = [];
  const notes: string[][] = p.floors.map(() => []);
  const laps: Lap[] = [];
  const floorBases = p.floors.map(
    (_, i) =>
      p.meshToPlinthMm +
      p.floors.slice(0, i).reduce((a, f) => a + f.heightMm, 0),
  );
  const roof = p.meshToPlinthMm + p.floors.reduce((a, f) => a + f.heightMm, 0);
  const maxDim = Math.max(p.widthMm, p.depthMm);
  // IS 13920 ductile column lap screening: full lap inside central half,
  // outside the joint and twice the greatest column dimension from its faces.
  const zones = p.floors.map((f, i) => {
    const clear = f.heightMm - f.jointDepthMm;
    const margin = Math.max(clear / 4, 2 * maxDim);
    const low = floorBases[i]! + margin;
    const high = floorBases[i]! + clear - margin;
    const start = Math.ceil((low + high - p.lapMm) / 2);
    return {
      floor: i,
      low,
      high,
      start,
      end: start + p.lapMm,
      valid:
        clear > 0 && p.lapMm > 0 && start >= low && start + p.lapMm <= high,
    };
  });
  const barArea = p.bars.reduce((a, b) => a + b.count * b.dia ** 2, 0);
  const groups: { area: number; bars: Bar[] }[] = [];
  let mainPending = false;
  // Partition by steel area, not count. Never assume adjacent splice groups
  // may overlap, even where two short laps might fit in a single storey.
  for (const b of [...p.bars].sort((a, b) => b.dia - a.dia)) {
    for (let j = 0; j < b.count; j++) {
      let g = groups.find((g) => g.area + b.dia ** 2 <= barArea / 2);
      if (!g) {
        g = { area: 0, bars: [] };
        groups.push(g);
      }
      g.area += b.dia ** 2;
      const old = g.bars.find((x) => x.dia === b.dia);
      if (old) old.count++;
      else g.bars.push({ dia: b.dia, count: 1 });
    }
  }
  const baseExtra = p.bbs.baseExtraMm ?? 0;
  const roofExtra = p.bbs.roofExtraMm ?? 0;
  if (p.bbs.baseExtraMm === undefined || p.bbs.roofExtraMm === undefined)
    mainPending = true;
  if (mainPending)
    warnings.push(
      'Footing/roof anchorage inputs unresolved; main steel quantity pending.',
    );
  const available = p.stockMm - p.cutLossMm;
  // Floor-wise lifts are a handling constraint, not a stock optimization.
  // Starter: footing mesh to the first storey's lap. Following pieces span
  // adjacent storey lap zones, with a short terminal roof piece. Procurement
  // is in the storey where each piece first enters concrete, not its lap end.
  const plannedCuts: ColumnCut[] = [];
  const plannedNotes: string[][] = p.floors.map(() => []);
  const plannedLaps: Lap[] = [];
  const needsSplices = p.floors.length > 1;
  const stagger = Math.ceil(1.3 * p.lapMm);
  const envelope = p.lapMm + Math.max(0, groups.length - 1) * stagger;
  if (!p.floors.length || !groups.length || p.count <= 0 || available <= 0) {
    mainPending = true;
    warnings.push(
      'Floor heights or supplier stock length missing; floor-wise main steel pending.',
    );
  }
  if (
    needsSplices &&
    (p.bars.some((b) => b.dia > 32) || groups.some((g) => g.area > barArea / 2))
  ) {
    mainPending = true;
    warnings.push(
      'Floor-wise lap groups cannot satisfy bar diameter/50% steel area limits; obtain an approved coupler or splice schedule.',
    );
  }
  if (
    needsSplices &&
    zones.some((z) => !z.valid || z.high - z.low < envelope)
  ) {
    mainPending = true;
    warnings.push(
      'Floor-wise staggered laps do not fit the eligible central-half zones (1.3 × lap centre spacing). Main steel pending an approved splice/coupler arrangement; no multi-floor bars substituted.',
    );
  }
  if (!mainPending) {
    for (const [gi, g] of groups.entries()) {
      const mark = p.mark + '-G' + (gi + 1);
      const chosen: Lap[] = needsSplices
        ? zones.map((z) => {
            const start =
              Math.ceil(z.low + (z.high - z.low - envelope) / 2) + gi * stagger;
            return { floor: z.floor, start, end: start + p.lapMm };
          })
        : [];
      // Rounding must not move a splice outside its eligible zone.
      if (
        chosen.some(
          (z) => z.start < zones[z.floor]!.low || z.end > zones[z.floor]!.high,
        )
      ) {
        mainPending = true;
        warnings.push(
          mark +
            ': rounded floor-wise lap exceeds the eligible zone; splice arrangement pending.',
        );
        break;
      }
      let from = 0;
      for (const [i, z] of [
        ...chosen,
        { floor: p.floors.length - 1, start: roof, end: roof },
      ].entries()) {
        const terminal = i === chosen.length;
        const stage = terminal ? p.floors.length - 1 : Math.max(0, z.floor - 1);
        const lengthMm = Math.ceil(
          z.end - from + (i === 0 ? baseExtra : 0) + (terminal ? roofExtra : 0),
        );
        if (!(lengthMm > 0 && lengthMm <= available)) {
          mainPending = true;
          warnings.push(
            mark +
              ': floor-wise lift exceeds supplier stock or has invalid length; approved splice/coupler arrangement required.',
          );
          break;
        }
        for (const bar of g.bars)
          plannedCuts.push({
            stage,
            diameter: bar.dia,
            lengthMm,
            count: bar.count * p.count,
            mark: mark + (terminal ? '-roof' : '-L' + (i + 1)),
          });
        plannedNotes[stage]!.push(
          mark +
            ': ' +
            lengthMm +
            ' mm × ' +
            g.bars
              .map((bar) => bar.count * p.count + ' nos Ø' + bar.dia)
              .join(' + ') +
            (terminal
              ? ' — terminal roof lift'
              : ' — ' +
                (i === 0 ? 'mesh starter' : 'one-storey lift') +
                '; lap in floor ' +
                (z.floor + 1) +
                ' (' +
                (z.start - floorBases[z.floor]!) +
                '–' +
                (z.end - floorBases[z.floor]!) +
                ' mm above slab/plinth)'),
        );
        from = z.start;
      }
      plannedLaps.push(...chosen);
      if (mainPending) break;
    }
  }
  // Never publish a partial main-bar schedule after one group fails screening.
  if (!mainPending) {
    cuts.push(...plannedCuts);
    laps.push(...plannedLaps);
    for (const [i, rows] of plannedNotes.entries()) notes[i]!.push(...rows);
  }

  const rings = planColumnRings(p, laps);
  cuts.push(...rings.cuts);
  warnings.push(...rings.warnings);
  rings.notes.forEach((rows, i) => notes[i]!.push(...rows));
  return {
    cuts,
    notes,
    warnings,
    laps,
    mainPending,
    pending: mainPending || rings.pending,
  };
}

// IS 13920:2016 7.3.2.1(a) limits link spacing along the full lap.
const LAP_LINK_SPACING_MM = 100;

export function planColumnRings(p: PlanInput, laps: Lap[] = []) {
  const cuts: ColumnCut[] = [];
  const notes: string[][] = p.floors.map(() => []);
  const warnings: string[] = [];
  const available = p.stockMm - p.cutLossMm;
  const ringsPerLevel = p.ringsPerLevel ?? 1;
  const maxDim = Math.max(p.widthMm, p.depthMm);
  const floorBases = p.floors.map(
    (_, i) =>
      p.meshToPlinthMm +
      p.floors.slice(0, i).reduce((n, f) => n + f.heightMm, 0),
  );
  const {
    centreW,
    centreD,
    hookMm: hook,
    cutLengthMm,
  } = columnRingFormula(p.widthMm, p.depthMm, p.coverMm, p.ringDia);
  // Preliminary straight-centreline perimeter + two 135-degree hook tails.
  // Actual bend radius/mandrel and shape allowance must be supplied by BBS.
  const ringLength = p.bbs.ringCutLengthMm || cutLengthMm;
  if (!p.bbs.ringCutLengthMm)
    warnings.push(
      'Ring cut uses centreline perimeter + two 135° hook tails; verify bend allowance/mandrel against drawing.',
    );
  if (Math.min(p.widthMm, p.depthMm) < 300)
    warnings.push(
      'Column dimension below 300 mm; verify applicable ductile detailing minimum with engineer.',
    );
  if (p.bbs.crossTieCount === undefined)
    warnings.push('Cross-ties and ring arrangement not confirmed.');
  let ringPending = false;
  if (
    p.bbs.crossTieCount === undefined ||
    centreW <= 0 ||
    centreD <= 0 ||
    ringLength <= 0 ||
    ringLength > available ||
    (p.bbs.crossTieCount &&
      (!p.bbs.crossTieCutLengthMm || p.bbs.crossTieCutLengthMm > available))
  ) {
    warnings.push(
      'Ring/cross-tie geometry or stock length invalid; ring quantity pending.',
    );
    ringPending = true;
  } else {
    const endSpacing = Math.max(
      1,
      Math.min(
        p.ringSpacingMm,
        75,
        6 * Math.min(...p.bars.map((b) => b.dia)),
        Math.min(p.widthMm, p.depthMm) / 4,
      ),
    );
    const regularSpacing = Math.max(
      1,
      p.enteredRingSpacing
        ? p.ringSpacingMm
        : Math.min(p.ringSpacingMm, Math.min(p.widthMm, p.depthMm) / 2, 150),
    );
    for (const [i, f] of p.floors.entries()) {
      const lo =
        i === 0
          ? Math.max(0, p.meshToPlinthMm - p.concreteToPlinthMm)
          : floorBases[i]!;
      const base = floorBases[i]!;
      const hi = base + f.heightMm;
      const clear = Math.max(0, f.heightMm - f.jointDepthMm);
      const confine = Math.max(clear / 6, maxDim, 450);
      const endZones = p.enteredRingSpacing
        ? []
        : [
            { start: lo, end: Math.min(hi, base + confine) },
            { start: Math.max(lo, base + clear - confine), end: hi },
          ];
      const lapZones =
        p.enteredRingSpacing && regularSpacing <= LAP_LINK_SPACING_MM
          ? []
          : laps.filter((z) => z.floor === i);
      const bounds = [
        ...new Set([
          lo,
          hi,
          ...endZones.flatMap((z) => [z.start, z.end]),
          ...lapZones.flatMap((z) => [z.start, z.end]),
        ]),
      ]
        .filter((x) => x >= lo && x <= hi)
        .sort((a, b) => a - b);
      let rings = i === 0 ? 1 : 0; // boundary ring counted once
      for (let j = 1; j < bounds.length; j++) {
        const a = bounds[j - 1]!,
          b = bounds[j]!,
          mid = (a + b) / 2;
        const spacing = endZones.some((z) => mid >= z.start && mid <= z.end)
          ? endSpacing
          : lapZones.some((z) => mid >= z.start && mid <= z.end)
            ? Math.min(regularSpacing, LAP_LINK_SPACING_MM)
            : regularSpacing;
        // Avoid a surplus interval when conversion to millimetres introduces
        // a floating-point remainder at an exact multiple of the spacing.
        rings += Math.ceil((b - a) / spacing - 1e-9);
      }
      for (let ring = 1; ring <= ringsPerLevel; ring++) {
        cuts.push({
          stage: i,
          diameter: p.ringDia,
          lengthMm: ringLength,
          count: rings * p.count,
          mark: `${p.mark}-R${ring === 1 ? '' : ring}`,
        });
      }
      if (p.bbs.crossTieCount && p.bbs.crossTieCutLengthMm)
        cuts.push({
          stage: i,
          diameter: p.ringDia,
          lengthMm: p.bbs.crossTieCutLengthMm,
          count: rings * p.count * p.bbs.crossTieCount,
          mark: p.mark + '-X',
        });
      notes[i]!.push(
        p.mark +
          ': ' +
          rings * ringsPerLevel +
          ' rings/column × ' +
          ringLength +
          ' mm; centreline ' +
          Math.round(centreW) +
          '×' +
          Math.round(centreD) +
          ' mm; 2 hook tails × ' +
          hook +
          (p.enteredRingSpacing
            ? ` mm; entered spacing ${p.ringSpacingMm} mm over ${(hi - lo).toFixed(1)} mm concrete height${lapZones.length ? `, reduced to ≤ ${LAP_LINK_SPACING_MM} mm in lap zones` : ''}; shared boundary counted once.`
            : ' mm; spacing normal ≤ ' +
              Math.floor(regularSpacing) +
              ' mm, confinement ≤ ' +
              Math.floor(endSpacing) +
              ' mm, lap ≤ 100 mm; confirm joint/footing ties and exact bend shape.'),
      );
    }
  }
  return { cuts, notes, warnings, pending: ringPending };
}

export type ColumnStockRow = {
  stage: number;
  diameter: number;
  rods: number;
  installedMm: number;
  openingMm: number;
  closingMm: number;
  lossMm: number;
  stockMm: number;
  /** Grouped physical cuts, including opening individual remnant lengths. */
  moves: {
    fromMm: number;
    cutMm: number;
    remainderMm: number;
    count: number;
  }[];
  remnants: { lengthMm: number; count: number }[];
};
/** Best-fit decreasing within each stage, carry actual individual remnants
 * (not a pooled total of metres) forward. Never combine short offcuts. */
export function allocateColumnStock(
  cuts: ColumnCut[],
  stockMm: number,
  cutLossMm: number,
): ColumnStockRow[] {
  const rows: ColumnStockRow[] = [];
  const inventory = new Map<number, Map<number, number>>();
  for (const stage of [...new Set(cuts.map((c) => c.stage))].sort(
    (a, b) => a - b,
  )) {
    const stageCuts = cuts.filter((c) => c.stage === stage);
    for (const diameter of [...new Set(stageCuts.map((c) => c.diameter))].sort(
      (a, b) => b - a,
    )) {
      const bin = inventory.get(diameter) ?? new Map<number, number>();
      inventory.set(diameter, bin);
      const total = () =>
        [...bin].reduce((n, [len, count]) => n + len * count, 0);
      const add = (len: number, count: number) => {
        if (len > 0 && count) bin.set(len, (bin.get(len) ?? 0) + count);
      };
      const openingMm = total();
      const moves = new Map<
        string,
        { fromMm: number; cutMm: number; remainderMm: number; count: number }
      >();
      let rods = 0,
        installedMm = 0,
        lossMm = 0;
      for (const c of stageCuts
        .filter((c) => c.diameter === diameter)
        .sort((a, b) => b.lengthMm - a.lengthMm)) {
        const need = c.lengthMm + cutLossMm;
        if (!(need > 0 && need <= stockMm))
          throw new Error('Column cut exceeds stock length');
        let remaining = c.count;
        installedMm += remaining * c.lengthMm;
        lossMm += remaining * cutLossMm;
        while (remaining > 0) {
          const best = [...bin.keys()]
            .filter((l) => l >= need)
            .sort((a, b) => a - b)[0];
          if (best === undefined) {
            // Buy only enough stock for the remaining pieces of this length.
            const per = Math.floor(stockMm / need);
            const buy = Math.ceil(remaining / per);
            rods += buy;
            add(stockMm, buy);
            continue;
          }
          const available = bin.get(best)!;
          const take = Math.min(available, remaining);
          if (take === available) bin.delete(best);
          else bin.set(best, available - take);
          add(best - need, take);
          const key = best + ':' + c.lengthMm;
          const old = moves.get(key);
          if (old) old.count += take;
          else
            moves.set(key, {
              fromMm: best,
              cutMm: c.lengthMm,
              remainderMm: best - need,
              count: take,
            });
          remaining -= take;
        }
      }
      rows.push({
        stage,
        diameter,
        rods,
        installedMm,
        openingMm,
        closingMm: total(),
        lossMm,
        stockMm,
        moves: [...moves.values()],
        remnants: [...bin]
          .sort(([a], [b]) => b - a)
          .map(([lengthMm, count]) => ({ lengthMm, count })),
      });
    }
  }
  return rows;
}
