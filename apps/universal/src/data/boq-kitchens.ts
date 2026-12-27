import type { KitchenMeasure } from '@business-os/core/construction-boq';
import type { JsonValue, WorkspaceData } from './workspace-types.ts';

export const maxMeasuredKitchens = 30;
export const kitchenFields = [
  ['platformFeet', 'Platform length (ft)'],
  ['platformDepthFeet', 'Platform depth (ft)'],
  ['wallTileFeet', 'Wall tile length (ft)'],
  ['wallTileHeightFeet', 'Wall tile height (ft)'],
] as const;

export function kitchenDraftRows(value: JsonValue | undefined) {
  return Array.isArray(value)
    ? value.filter(
        (row): row is WorkspaceData =>
          !!row && typeof row === 'object' && !Array.isArray(row),
      )
    : [];
}

export function boqKitchenMeasures(
  rows: readonly { floor: string; inputs: WorkspaceData }[],
) {
  const measuredFloors = new Set(
    rows
      .filter(({ inputs }) => inputs.kitchenSchedule != null)
      .map(({ floor }) => floor),
  );
  const schedules = new Map<string, KitchenMeasure[]>();
  const measuredRows = rows.map(({ floor, inputs }) => {
    if (!measuredFloors.has(floor)) return { floor, inputs };
    const raw = inputs.kitchenSchedule;
    const count = inputs.count_kitchens ?? '';
    if (raw == null) {
      if (count === '0') return { floor, inputs };
      throw new Error(
        `Measure the kitchens or enter zero kitchens for every section of ${floor}.`,
      );
    }
    const kitchens = kitchenDraftRows(raw);
    if (!Array.isArray(raw) || raw.length !== kitchens.length)
      throw new Error(`Review the saved kitchen measurements on ${floor}.`);
    const schedule = schedules.get(floor) ?? [];
    if (schedule.length + kitchens.length > maxMeasuredKitchens)
      throw new Error(`Use up to 30 kitchen measurements on ${floor}.`);
    for (const item of kitchens) {
      const { id } = item;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (
        typeof id !== 'string' ||
        !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
        schedule.some((kitchen) => kitchen.id === id) ||
        !name ||
        name.length > 80
      )
        throw new Error(`Review each kitchen name and identity on ${floor}.`);
      const dimensions = Object.fromEntries(
        kitchenFields.map(([key]) => {
          const value = item[key];
          if (
            typeof value !== 'string' ||
            !/^\d{1,3}(?:\.\d{1,2})?$/.test(value.trim()) ||
            Number(value) > 500
          )
            throw new Error(
              `Enter each dimension from 0 to 500 ft for ${name}.`,
            );
          return [key, Number(value)];
        }),
      ) as Omit<KitchenMeasure, 'id' | 'name'>;
      if (
        !!dimensions.platformFeet !== !!dimensions.platformDepthFeet ||
        !!dimensions.wallTileFeet !== !!dimensions.wallTileHeightFeet
      )
        throw new Error(`Enter both dimensions or two zeros for ${name}.`);
      schedule.push({ id, name, ...dimensions });
    }
    schedules.set(floor, schedule);
    return {
      floor,
      inputs: { ...inputs, count_kitchens: String(kitchens.length) },
    };
  });
  return { measuredRows, schedules };
}
