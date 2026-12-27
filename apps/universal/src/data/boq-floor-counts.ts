import type { JsonValue, WorkspaceData } from './workspace-types.ts';

type CountField = readonly [key: string, label: string, ...metadata: string[]];

export function boqEstimateRows(
  rows: JsonValue | undefined,
  fields: readonly CountField[],
) {
  if (!Array.isArray(rows)) return rows ?? null;
  const countKeys = new Set(fields.map(([key]) => 'count_' + key));
  return rows.map((row) =>
    row && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(
          Object.entries(row).filter(([key]) => !countKeys.has(key)),
        )
      : row,
  );
}

export function boqFloorCounts(
  rows: readonly { floor: string; inputs: WorkspaceData }[],
  fields: readonly CountField[],
) {
  const levels = new Map<string, WorkspaceData[]>();
  for (const { floor, inputs } of rows) {
    const group = levels.get(floor) ?? [];
    group.push(inputs);
    levels.set(floor, group);
  }

  return Object.fromEntries(
    [...levels].map(([floor, group]) => {
      const counts: [string, number][] = [];
      for (const [key, label] of fields) {
        const values = group.map((inputs) => inputs['count_' + key] ?? '');
        if (values.every((value) => value === '')) continue;
        if (
          values.some(
            (value) => typeof value !== 'string' || !/^\d{1,3}$/.test(value),
          )
        )
          throw new Error(
            `Enter ${label.toLowerCase()} as whole numbers from 0 to 999 for every measured section of ${floor}.`,
          );
        const total = values.reduce<number>(
          (sum, value) => sum + Number(value),
          0,
        );
        if (total > 999)
          throw new Error(
            `Total ${label.toLowerCase()} for ${floor} cannot exceed 999.`,
          );
        counts.push([key, total]);
      }
      return [floor, Object.fromEntries(counts)];
    }),
  );
}
