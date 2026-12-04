/** Physical cut pieces, including any already-calculated lap/anchorage. */
export type SteelPiece = { lengthMm: number; count: number };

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
  stockLengthMm?: number;
  steelCutLossMm?: number;
};

/** Shared best-fit inventory, chronological by stage and by diameter.
 * Different stock lengths are retained as physical individual remnants;
 * remnants are never joined to satisfy an unspliced piece. */
export function reuseStructuralSteel<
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
        output.order = `${row.rods} new rods · compatible offcuts reused across members/floors; buy charged once`;
      }
    }
  }
  return result;
}
