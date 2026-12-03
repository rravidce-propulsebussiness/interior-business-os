/** Integer interval search. Each next level must differ from the previous
 * by [minDelta, maxDelta]. Forward propagation retains every feasible level;
 * backward selection returns one consistent path, rather than a local guess. */
export function solveSpliceLevels(
  ranges: { low: number; high: number }[],
  links: { minDelta: number; maxDelta: number }[],
  preferHigh: boolean,
) {
  if (!ranges.length || links.length !== ranges.length - 1) return undefined;
  const feasible: { low: number; high: number }[] = [];
  for (const [i, range] of ranges.entries()) {
    let low = Math.ceil(range.low),
      high = Math.floor(range.high);
    if (i) {
      const previous = feasible[i - 1]!,
        link = links[i - 1]!;
      low = Math.max(low, previous.low + Math.ceil(link.minDelta));
      high = Math.min(high, previous.high + Math.floor(link.maxDelta));
    }
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high)
      return undefined;
    feasible.push({ low, high });
  }
  const levels: number[] = [];
  for (let i = feasible.length - 1; i >= 0; i--) {
    let { low, high } = feasible[i]!;
    if (i < feasible.length - 1) {
      const link = links[i]!;
      low = Math.max(low, levels[i + 1]! - Math.floor(link.maxDelta));
      high = Math.min(high, levels[i + 1]! - Math.ceil(link.minDelta));
    }
    if (low > high) return undefined;
    levels[i] = preferHigh ? high : low;
  }
  return levels;
}

/** A first-fit grouping can incorrectly require three splice levels even
 * when two equal-area groups exist. Solve that partition exactly. */
export function balancedSpliceGroups(bars: { dia: number; count: number }[]) {
  const merged = new Map<number, number>();
  for (const bar of bars)
    merged.set(bar.dia, (merged.get(bar.dia) ?? 0) + bar.count);
  const ordered = [...merged]
    .sort(([a], [b]) => b - a)
    .map(([dia, count]) => ({ dia, count }));
  const total = ordered.reduce((n, b) => n + b.count * b.dia ** 2, 0);
  const groups: { area: number; bars: typeof bars }[] = [];
  for (const bar of ordered)
    for (let i = 0; i < bar.count; i++) {
      let group = groups.find((g) => g.area + bar.dia ** 2 <= total / 2);
      if (!group) {
        group = { area: 0, bars: [] };
        groups.push(group);
      }
      group.area += bar.dia ** 2;
      const entry = group.bars.find((b) => b.dia === bar.dia);
      if (entry) entry.count++;
      else group.bars.push({ dia: bar.dia, count: 1 });
    }
  if (groups.length <= 2 || total % 2) return { groups, total, bars: ordered };
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const divisor = ordered.reduce((n, b) => gcd(n, b.dia ** 2), 0);
  const target = total / (2 * divisor);
  if (!Number.isInteger(target)) return { groups, total, bars: ordered };
  const pieces = ordered.flatMap((b) =>
    Array.from({ length: b.count }, () => b.dia),
  );
  // Bound work for malformed/unusually large imports; existing valid groups
  // remain available rather than claiming a failed exhaustive partition.
  if (target > 100000 || pieces.length > 256)
    return { groups, total, bars: ordered };
  const reached = new Int32Array(target + 1).fill(-1);
  reached[0] = -2;
  for (const [index, dia] of pieces.entries()) {
    const weight = dia ** 2 / divisor;
    for (let sum = target; sum >= weight; sum--)
      if (reached[sum] === -1 && reached[sum - weight] !== -1)
        reached[sum] = index;
    if (reached[target] !== -1) break;
  }
  if (reached[target] === -1) return { groups, total, bars: ordered };
  const selected = new Map<number, number>();
  for (let sum = target; sum > 0;) {
    const dia = pieces[reached[sum]!]!;
    selected.set(dia, (selected.get(dia) ?? 0) + 1);
    sum -= dia ** 2 / divisor;
  }
  return {
    bars: ordered,
    total,
    groups: [true, false].map((first) => ({
      area: total / 2,
      bars: ordered
        .map((b) => ({
          dia: b.dia,
          count: first
            ? (selected.get(b.dia) ?? 0)
            : b.count - (selected.get(b.dia) ?? 0),
        }))
        .filter((b) => b.count > 0),
    })),
  };
}
