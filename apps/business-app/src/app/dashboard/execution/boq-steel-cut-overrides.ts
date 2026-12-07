import type { SteelPiece } from '@business-os/core/construction-boq';

export type SteelCutOverrides = Record<string, SteelPiece[]>;

type CutOutput = {
  name: string;
  material?: string;
  quantity: number;
  unit: string;
  diameter?: number;
  steelCuts?: SteelPiece[];
  stockLengthMm?: number;
  steelCutLossMm?: number;
};
type CutLine = {
  name: string;
  kind: string;
  section: string;
  inputs: Record<string, unknown>;
  columnCuts?: unknown[];
};

export function steelCutOverrideKey(line: CutLine, output: CutOutput) {
  // Footings and stairs may have several independent rows in one stage.
  // Their references stay the same when dimensions or group counts change.
  const member =
    line.inputs.footingRef ??
    (line.kind === 'quote-staircase'
      ? line.name.replace(/ \(\d+(?: × \d+)? risers\)$/, '')
      : '');
  return JSON.stringify([line.section, line.kind, member, output.name]);
}

export function editedSteelCuts(
  line: CutLine,
  output: CutOutput,
  overrides: SteelCutOverrides,
) {
  if (
    line.columnCuts?.length ||
    output.material !== 'steel' ||
    !output.diameter ||
    !output.stockLengthMm
  )
    return undefined;
  const max = output.stockLengthMm - (output.steelCutLossMm ?? 0);
  const cuts = overrides[steelCutOverrideKey(line, output)];
  return cuts?.length &&
    cuts.every(
      ({ count, lengthMm }) =>
        Number.isInteger(count) &&
        count >= 0 &&
        count <= 1_000_000_000 &&
        Number.isFinite(lengthMm) &&
        lengthMm > 0 &&
        lengthMm <= max + 0.000001,
    )
    ? cuts
    : undefined;
}

export function ambiguousSteelCutKeys(
  lines: (CutLine & { outputs: CutOutput[] })[],
) {
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const line of lines) {
    for (const output of line.outputs) {
      if (output.material !== 'steel') continue;
      const key = steelCutOverrideKey(line, output);
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
  }
  return ambiguous;
}

export function applySteelCutOverrides<
  T extends CutLine & { outputs: CutOutput[] },
>(lines: T[], overrides: SteelCutOverrides): T[] {
  if (!Object.keys(overrides).length) return lines;
  const ambiguous = ambiguousSteelCutKeys(lines);
  return lines.map((line) => ({
    ...line,
    outputs: line.outputs.map((output) => {
      if (
        !output.steelCuts?.length ||
        ambiguous.has(steelCutOverrideKey(line, output))
      )
        return output;
      const edits = editedSteelCuts(line, output, overrides);
      if (!edits) return output;
      const steelCuts = edits
        .filter((cut) => cut.count > 0)
        .map((cut) => ({
          ...cut,
          lengthMm: Math.min(
            cut.lengthMm,
            output.stockLengthMm! - (output.steelCutLossMm ?? 0),
          ),
        }));
      // Fixed pieces replace this diameter's automatic pattern. The shared
      // allocator still optimizes other diameters and reuses compatible stock.
      const next = { ...output, steelCuts };
      if ('steelRuns' in next) delete next.steelRuns;
      if ('steelAdditionalLaps' in next) delete next.steelAdditionalLaps;
      if ('steelAdditionalLapMm' in next) delete next.steelAdditionalLapMm;
      if (!steelCuts.length)
        Object.assign(next, {
          quantity: 0,
          rods: 0,
          weightKg: 0,
          installedWeightKg: 0,
          order: '0 new rods',
        });
      return next;
    }),
  })) as T[];
}
