/** Physical cut pieces, including any already-calculated lap/anchorage. */
export type SteelPiece = { lengthMm: number; count: number };
/** Continuous BOQ run; additional joints must include lapMm of steel each. */
export type SteelRun = SteelPiece & { lapMm: number };

/** Split only runs that already require splicing; retain an overlap at every
 * stock-length join. Offcut reuse never adds a new splice to a short piece. */
export function steelPieces(
  lengthMm: number,
  count: number,
  stockMm: number,
  lapMm = 0,
): SteelPiece[] {
  if (!(lengthMm > 0 && count > 0 && stockMm > 0)) return [];
  if (lengthMm <= stockMm + 0.001)
    return [{ lengthMm: Math.min(lengthMm, stockMm), count }];
  if (!(lapMm > 0 && lapMm < stockMm))
    throw new Error('A steel run exceeding stock needs an explicit overlap');
  const joins = Math.ceil((lengthMm - stockMm) / (stockMm - lapMm) - 1e-9);
  return [
    { lengthMm: stockMm, count: count * joins },
    { lengthMm: lengthMm - joins * (stockMm - lapMm), count },
  ];
}

type Output = {
  material?: string;
  diameter?: number;
  quantity: number;
  unit: string;
  rods?: number;
  weightKg?: number;
  installedWeightKg?: number;
  source?: string;
  order?: string;
  steelCuts?: SteelPiece[];
  steelRuns?: SteelRun[];
  steelAdditionalLaps?: number;
  steelAdditionalLapMm?: number;
  stockLengthMm?: number;
  steelCutLossMm?: number;
};

/** Shared best-fit inventory, chronological by stage and by diameter.
 * Different stock lengths are retained as physical individual remnants;
 * remnants are never joined to satisfy an unspliced piece. */
function allocateStructuralSteel<
  T extends { section: string; outputs: Output[] },
>(lines: T[], stages: string[]): T[] {
  const result = lines.map((line) => ({
    ...line,
    outputs: line.outputs.map((output) => ({ ...output })),
  }));
  const inventory = new Map<number, Map<number, number>>();
  for (const stage of stages) {
    const requests = result
      .filter((line) => line.section === stage)
      .flatMap((line) => line.outputs)
      .filter(
        (output) =>
          output.material === 'steel' &&
          output.diameter &&
          output.stockLengthMm &&
          output.steelCuts?.length,
      );
    for (const diameter of [
      ...new Set(requests.map((output) => output.diameter!)),
    ].sort((a, b) => b - a)) {
      const pool = inventory.get(diameter) ?? new Map<number, number>();
      inventory.set(diameter, pool);
      const total = () =>
        [...pool].reduce((sum, [length, count]) => sum + length * count, 0);
      const add = (length: number, count: number) => {
        if (length > 0.001 && count > 0)
          pool.set(length, (pool.get(length) ?? 0) + count);
      };
      const opening = total();
      const owners = requests.filter((output) => output.diameter === diameter);
      const stats = new Map(
        owners.map((output) => [
          output,
          { rods: 0, purchased: 0, installed: 0, loss: 0 },
        ]),
      );
      const cuts = owners
        .flatMap((output) =>
          output.steelCuts!.map((cut) => ({ output, ...cut })),
        )
        .sort((a, b) => b.lengthMm - a.lengthMm);
      for (const cut of cuts) {
        const row = stats.get(cut.output)!;
        const stock = cut.output.stockLengthMm!;
        const loss = cut.output.steelCutLossMm ?? 0;
        const need = cut.lengthMm + loss;
        if (!(
          Number.isFinite(need) &&
          need > 0 &&
          need <= stock + 0.001 &&
          Number.isInteger(cut.count) &&
          cut.count > 0
        ))
          throw new Error('Invalid structural steel cut');
        row.installed += cut.lengthMm * cut.count;
        row.loss += loss * cut.count;
        let remaining = cut.count;
        while (remaining > 0) {
          const best = [...pool.keys()]
            .filter((length) => length + 0.001 >= need)
            .sort((a, b) => a - b)[0];
          if (best === undefined) {
            const per = Math.max(1, Math.floor((stock + 0.001) / need));
            const buy = Math.ceil(remaining / per);
            row.rods += buy;
            row.purchased += stock * buy;
            add(stock, buy);
          } else {
            const available = pool.get(best)!;
            const take = Math.min(available, remaining);
            if (take === available) pool.delete(best);
            else pool.set(best, available - take);
            add(Math.max(0, best - need), take);
            remaining -= take;
          }
        }
      }
      const closing = total();
      const kgPerMm = (diameter * diameter) / 162 / 1000;
      const m = (mm: number) => (mm / 1000).toFixed(2);
      for (const output of owners) {
        const row = stats.get(output)!;
        output.quantity = output.rods = row.rods;
        output.weightKg = Number((row.purchased * kgPerMm).toFixed(2));
        output.installedWeightKg = Number((row.installed * kgPerMm).toFixed(2));
        const estimated = output.source?.startsWith('BOQ quantity estimate');
        output.source =
          `${estimated ? 'BOQ quantity estimate — lap/stagger allowances; ' : ''}Shared steel cutting · ${output.stockLengthMm} mm stock · member cut ${m(row.installed)} m · member cutting loss ${m(row.loss)} m · stage pool opening ${m(opening)} m · closing ${m(closing)} m. Laps and anchorage retained.`.slice(
            0,
            300,
          );
        output.order = output.steelAdditionalLaps
          ? `${row.rods} new rods · ${output.steelAdditionalLaps} extra overlaps add ${((output.steelAdditionalLapMm ?? 0) / 304.8).toFixed(2)} ft steel · offcuts reused; BOQ splice allowance`
          : `${row.rods} new rods · compatible offcuts reused across members/floors; buy charged once`;
      }
    }
  }
  return result;
}

/** Compare practical cutting caps, retaining a physical lap at every new join.
 * Only expressly spliceable BOQ runs participate; column bars and stirrups
 * remain fixed cuts. This selects a purchasing allowance, not splice locations. */
export function reuseStructuralSteel<
  T extends { section: string; outputs: Output[] },
>(lines: T[], stages: string[]): T[] {
  let best = allocateStructuralSteel(lines, stages);
  if (!lines.some((line) => line.outputs.some((o) => o.steelRuns?.length)))
    return best;
  const score = (rows: T[]) =>
    rows
      .flatMap((l) => l.outputs)
      .reduce(
        (s, o) => {
          if (o.material === 'steel') {
            s.purchase += o.weightKg ?? 0;
            s.installed += o.installedWeightKg ?? 0;
          }
          return s;
        },
        { purchase: 0, installed: 0 },
      );
  let bestScore = score(best);
  for (const fraction of [0.75, 2 / 3, 0.6, 0.5, 0.4, 1 / 3]) {
    const candidate = lines.map((line) => ({
      ...line,
      outputs: line.outputs.map((output) => {
        if (!output.steelRuns?.length || !output.stockLengthMm)
          return { ...output };
        const cap =
          (output.stockLengthMm - (output.steelCutLossMm ?? 0)) * fraction;
        // Keep fixed pieces sharing the output, such as same-diameter stirrups.
        const fixed = new Map<number, number>();
        const key = (mm: number) => Number(mm.toFixed(6));
        for (const cut of output.steelCuts ?? [])
          fixed.set(
            key(cut.lengthMm),
            (fixed.get(key(cut.lengthMm)) ?? 0) + cut.count,
          );
        for (const run of output.steelRuns) {
          for (const cut of steelPieces(
            run.lengthMm,
            run.count,
            output.stockLengthMm,
            run.lapMm,
          )) {
            const k = key(cut.lengthMm),
              count = fixed.get(k) ?? 0;
            if (count < cut.count) return { ...output };
            fixed.set(k, count - cut.count);
          }
        }
        const cuts: SteelPiece[] = [...fixed]
          .filter(([, count]) => count > 0)
          .map(([lengthMm, count]) => ({ lengthMm, count }));
        let additionalLaps = 0,
          additionalLapMm = 0;
        for (const run of output.steelRuns) {
          // Avoid tiny lap-dominated scraps: every piece spans at least two
          // overlaps plus 100 mm, and cap can hold two such minimum pieces.
          const minPiece = Math.max(1000, 2 * run.lapMm + 100);
          if (!(run.lapMm > 0 && cap >= 2 * minPiece)) return { ...output };
          const joins = Math.max(
            0,
            Math.ceil((run.lengthMm - cap) / (cap - run.lapMm) - 1e-9),
          );
          const pieces = [
            ...Array<number>(joins).fill(cap),
            run.lengthMm - joins * (cap - run.lapMm),
          ];
          if (pieces.length > 1 && pieces[pieces.length - 1]! < minPiece) {
            const delta = minPiece - pieces[pieces.length - 1]!;
            pieces[pieces.length - 2]! -= delta;
            pieces[pieces.length - 1] = minPiece;
          }
          const baseJoins = Math.max(
            0,
            Math.ceil(
              (run.lengthMm - output.stockLengthMm) /
                (output.stockLengthMm - run.lapMm) -
                1e-9,
            ),
          );
          const extra = Math.max(0, joins - baseJoins) * run.count;
          additionalLaps += extra;
          additionalLapMm += extra * run.lapMm;
          cuts.push(
            ...pieces.map((lengthMm) => ({ lengthMm, count: run.count })),
          );
        }
        if (cuts.length > 2000) return { ...output };
        return {
          ...output,
          steelCuts: cuts,
          steelAdditionalLaps: additionalLaps,
          steelAdditionalLapMm: additionalLapMm,
        };
      }),
    })) as T[];
    const result = allocateStructuralSteel(candidate, stages);
    const next = score(result);
    if (
      next.purchase < bestScore.purchase - 0.01 ||
      (Math.abs(next.purchase - bestScore.purchase) <= 0.01 &&
        next.installed < bestScore.installed - 0.01)
    ) {
      best = result;
      bestScore = next;
    }
  }
  return best;
}
