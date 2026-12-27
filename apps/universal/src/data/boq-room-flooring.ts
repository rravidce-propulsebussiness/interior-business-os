import type { BoqRoom } from '@business-os/core/construction-boq';
import type { JsonValue, WorkspaceData } from './workspace-types.ts';

const maxMeasuredRooms = 40;

function hasMeasurements(value: JsonValue | undefined) {
  return typeof value === 'string' ? !!value.trim() : value != null;
}

export function boqRoomFlooring(
  rows: readonly { floor: string; inputs: WorkspaceData }[],
  parseFeet: (value: string) => number | null,
) {
  const plannedFloors = new Set(
    rows
      .filter(
        ({ inputs }) =>
          inputs.roomFlooringExcluded === true ||
          hasMeasurements(inputs.roomFlooringSchedule),
      )
      .map(({ floor }) => floor),
  );
  const schedules = new Map<string, BoqRoom[]>();
  for (const { floor, inputs } of rows) {
    if (!plannedFloors.has(floor)) continue;
    const rooms = schedules.get(floor) ?? [];
    schedules.set(floor, rooms);
    if (inputs.roomFlooringExcluded === true) continue;
    const value = inputs.roomFlooringSchedule;
    if (typeof value !== 'string' || !value.trim())
      throw new Error(
        `Measure or exclude room flooring in every section of ${floor}.`,
      );
    if (value.length > 4000)
      throw new Error(`Use up to 4,000 characters for rooms on ${floor}.`);
    const lines = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length + rooms.length > maxMeasuredRooms)
      throw new Error(`Use up to 40 measured rooms on ${floor}.`);
    for (const line of lines) {
      const [rawName, dimensions, ...extra] = line.split('=');
      const name = rawName?.trim() ?? '';
      const [length, width, ...parts] = dimensions?.split(/[×xX*]/) ?? [];
      const lengthFeet = parseFeet(length ?? '');
      const widthFeet = parseFeet(width ?? '');
      if (
        !name ||
        name.length > 60 ||
        extra.length ||
        parts.length ||
        lengthFeet == null ||
        widthFeet == null ||
        !Number.isFinite(lengthFeet) ||
        !Number.isFinite(widthFeet) ||
        lengthFeet < 0.01 ||
        widthFeet < 0.01 ||
        lengthFeet > 500 ||
        widthFeet > 500
      )
        throw new Error(
          `Use room name = length × width with valid feet on ${floor}.`,
        );
      rooms.push({ name, lengthFeet, widthFeet });
    }
  }
  return schedules;
}
