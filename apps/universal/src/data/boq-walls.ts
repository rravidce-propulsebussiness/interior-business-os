import type { WallMeasure } from '@business-os/core/construction-boq';
import type { JsonValue, WorkspaceData } from './workspace-types.ts';

export const maxWallsPerFloor = 50;

export function wallDraftRows(value: JsonValue | undefined) {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is WorkspaceData =>
      !!row && typeof row === 'object' && !Array.isArray(row),
  );
}

export function boqWalls(
  rows: readonly { floor: string; inputs: WorkspaceData }[],
  parseFeet: (value: string) => number | null,
) {
  const schedules = new Map<string, WallMeasure[]>();
  for (const { floor, inputs } of rows) {
    if (inputs.wallSchedule == null) continue;
    const wallRows = wallDraftRows(inputs.wallSchedule);
    if (
      !Array.isArray(inputs.wallSchedule) ||
      wallRows.length !== inputs.wallSchedule.length
    )
      throw new Error(`Review the saved wall measurements on ${floor}.`);
    const schedule = schedules.get(floor) ?? [];
    if (schedule.length + wallRows.length > maxWallsPerFloor)
      throw new Error(`Use up to 50 wall measurements on ${floor}.`);
    for (const row of wallRows) {
      const { id, location, thicknessIn, count } = row;
      const lengthFeet = parseFeet(String(row.lengthFeet ?? ''));
      const heightFeet = parseFeet(String(row.heightFeet ?? ''));
      const name = typeof row.name === 'string' ? row.name.trim() : '';
      if (
        typeof id !== 'string' ||
        !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
        id === 'estimate-internal' ||
        schedule.some((wall) => wall.id === id) ||
        !name ||
        name.length > 80 ||
        (location !== 'external' && location !== 'internal') ||
        (thicknessIn !== 4 && thicknessIn !== 9) ||
        typeof count !== 'string' ||
        !/^[1-9]\d{0,2}$/.test(count) ||
        Number(count) > 200 ||
        lengthFeet == null ||
        !Number.isFinite(lengthFeet) ||
        lengthFeet < 0.01 ||
        lengthFeet > 500 ||
        heightFeet == null ||
        !Number.isFinite(heightFeet) ||
        heightFeet < 0.01 ||
        heightFeet > 500
      )
        throw new Error(
          `Complete the name, quantity, length and height for each wall on ${floor}.`,
        );
      schedule.push({
        id,
        name,
        location,
        thicknessIn,
        count: Number(count),
        lengthFeet,
        heightFeet,
      });
    }
    if (schedule.length) schedules.set(floor, schedule);
  }
  return Object.fromEntries(schedules);
}
