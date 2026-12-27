import type { JsonValue, WorkspaceData } from './workspace-types.ts';

type CountField = readonly [key: string, label: string, ...metadata: string[]];
type FloorInput = { floor: string; inputs: WorkspaceData };
type OpeningParser = (value: string) => readonly { count: number }[];

export const doorOpeningFields = [
  ['mainDoors', 'Main door'],
  ['internalDoors', 'Internal door'],
  ['bathroomDoors', 'Bathroom door'],
  ['poojaDoors', 'Pooja door'],
  ['ventilators', 'Ventilator'],
  ['rollingShutters', 'Rolling shutter'],
] as const;

export function boqEstimateRows(
  rows: JsonValue | undefined,
  fields: readonly CountField[],
) {
  if (!Array.isArray(rows)) return rows ?? null;
  const countKeys = new Set(fields.map(([key]) => 'count_' + key));
  countKeys.add('windowSchedule');
  countKeys.add('wallSchedule');
  countKeys.add('kitchenSchedule');
  for (const [key] of doorOpeningFields) countKeys.add(key + 'Schedule');
  return rows.map((row) =>
    row && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(
          Object.entries(row).filter(([key]) => !countKeys.has(key)),
        )
      : row,
  );
}

export function boqFloorCounts(
  rows: readonly FloorInput[],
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

function readOpeningSchedules(
  rows: readonly FloorInput[],
  parse: OpeningParser,
  countKey: string,
  sizeKey: string,
  label: string,
) {
  const levelsWithSizes = new Set(
    rows
      .filter(({ inputs }) => {
        const value = inputs[sizeKey];
        return typeof value === 'string' ? !!value.trim() : value != null;
      })
      .map(({ floor }) => floor),
  );
  const schedules = new Map<string, string>();
  const measuredRows = rows.map(({ floor, inputs }) => {
    if (!levelsWithSizes.has(floor)) return { floor, inputs };
    const raw = inputs[sizeKey];
    const entered = inputs[countKey] ?? '';
    if (raw == null || (typeof raw === 'string' && !raw.trim())) {
      if (entered === '0') return { floor, inputs };
      throw new Error(
        `Enter ${label} sizes or a zero count for every section of ${floor}.`,
      );
    }
    if (typeof raw !== 'string' || raw.length > 200)
      throw new Error(
        `Use up to 200 characters for ${label} sizes on ${floor}.`,
      );
    let total = 0;
    const entries = raw.trim().split(/[,;+\n]/);
    for (const entry of entries) {
      const opening = parse(entry)[0];
      if (entry.split(/[×xX*]/).length !== 3 || !opening)
        throw new Error(
          `Enter each ${label} size as quantity × width × height for ${floor}.`,
        );
      total += opening.count;
    }
    if (
      entered !== '' &&
      (typeof entered !== 'string' ||
        !/^\d{1,3}$/.test(entered) ||
        Number(entered) !== total)
    )
      throw new Error(
        `The ${label} sizes and ${label} count must agree for ${floor}.`,
      );
    const schedule = [
      schedules.get(floor),
      ...entries.map((entry) => entry.trim()),
    ]
      .filter(Boolean)
      .join(',');
    if (schedule.length > 200)
      throw new Error(
        `Use up to 200 characters for ${label} sizes on ${floor}.`,
      );
    schedules.set(floor, schedule);
    return { floor, inputs: { ...inputs, [countKey]: String(total) } };
  });
  return { measuredRows, schedules };
}

export function boqOpeningSchedules(
  rows: readonly FloorInput[],
  parse: OpeningParser,
) {
  const windows = readOpeningSchedules(
    rows,
    parse,
    'count_windows',
    'windowSchedule',
    'window',
  );
  let measuredRows = windows.measuredRows;
  type DoorSchedules = Partial<
    Record<(typeof doorOpeningFields)[number][0], string>
  >;
  const doorSizes = new Map<string, DoorSchedules>();
  for (const [key, label] of doorOpeningFields) {
    const doors = readOpeningSchedules(
      measuredRows,
      parse,
      'count_' + key,
      key + 'Schedule',
      label.toLowerCase(),
    );
    measuredRows = doors.measuredRows;
    for (const [floor, schedule] of doors.schedules) {
      doorSizes.set(floor, { ...doorSizes.get(floor), [key]: schedule });
    }
  }
  return {
    measuredRows,
    windowSizes: Object.fromEntries(windows.schedules),
    doorSizes: Object.fromEntries(doorSizes),
  };
}
