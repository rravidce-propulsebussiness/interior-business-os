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

export const measuredFinishFields = [
  ['staircaseGraniteSqft', 'Staircase granite (sqft)', 100000],
  ['railingFeet', 'Staircase and balcony railing (ft)', 500],
  ['parkingFlooringSqft', 'Parking flooring area (sqft)', 100000],
  ['ceilingPaintSqft', 'Ceiling paint area (sqft)', 100000],
] as const;

export function boqTerraceWaterproofingArea(value: JsonValue | undefined) {
  if (value == null || value === '') return undefined;
  if (
    typeof value !== 'string' ||
    !/^\d+(?:\.\d{1,2})?$/.test(value) ||
    Number(value) > 100000
  )
    throw new Error(
      'Enter a terrace waterproofing area from 0 to 100000 sqft.',
    );
  return Number(value);
}

export function boqEstimateRows(
  rows: JsonValue | undefined,
  fields: readonly CountField[],
) {
  if (!Array.isArray(rows)) return rows ?? null;
  const countKeys = new Set(fields.map(([key]) => 'count_' + key));
  countKeys.add('windowSchedule');
  countKeys.add('wallSchedule');
  countKeys.add('kitchenSchedule');
  countKeys.add('bathroomSchedule');
  countKeys.add('roomFlooringSchedule');
  countKeys.add('roomFlooringExcluded');
  for (const [key] of measuredFinishFields) countKeys.add(key);
  for (const [key] of doorOpeningFields) countKeys.add(key + 'Schedule');
  return rows.map((row) =>
    row && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(
          Object.entries(row).filter(([key]) => !countKeys.has(key)),
        )
      : row,
  );
}

function floorSections(rows: readonly FloorInput[]) {
  const levels = new Map<string, WorkspaceData[]>();
  for (const { floor, inputs } of rows) {
    const group = levels.get(floor) ?? [];
    group.push(inputs);
    levels.set(floor, group);
  }
  return levels;
}

export function boqFloorCounts(
  rows: readonly FloorInput[],
  fields: readonly CountField[],
) {
  return Object.fromEntries(
    [...floorSections(rows)].map(([floor, group]) => {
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

export function boqMeasuredFinishes(rows: readonly FloorInput[]) {
  type Finishes = Partial<
    Record<(typeof measuredFinishFields)[number][0], number>
  >;
  const finishes = new Map<string, Finishes>();
  for (const [floor, group] of floorSections(rows)) {
    const values: Finishes = {};
    for (const [key, label, max] of measuredFinishFields) {
      const input = group.map((row) => row[key] ?? '');
      if (input.every((value) => value === '')) continue;
      let total = 0;
      for (const value of input) {
        if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value))
          throw new Error(
            `Enter ${label} or zero for every section of ${floor}.`,
          );
        total += Math.round(Number(value) * 100);
      }
      if (total > max * 100)
        throw new Error(`${label} cannot exceed ${max} on ${floor}.`);
      values[key] = total / 100;
    }
    finishes.set(floor, values);
  }
  return finishes;
}

function readSizeSchedules(
  rows: readonly FloorInput[],
  readCount: (value: string) => number,
  countKey: string,
  sizeKey: string,
  label: string,
  format: string,
  maxLength = 200,
  maxCount = 999,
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
  const counts = new Map<string, number>();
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
    if (typeof raw !== 'string' || raw.length > maxLength)
      throw new Error(
        `Use up to ${maxLength} characters for ${label} sizes on ${floor}.`,
      );
    let total = 0;
    const entries = raw.trim().split(/[,;+\n]/);
    for (const entry of entries) {
      const count = readCount(entry);
      if (!count)
        throw new Error(`Enter each ${label} size as ${format} for ${floor}.`);
      total += count;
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
    if (schedule.length > maxLength)
      throw new Error(
        `Use up to ${maxLength} characters for ${label} sizes on ${floor}.`,
      );
    const count = (counts.get(floor) ?? 0) + total;
    if (count > maxCount)
      throw new Error(
        `Use up to ${maxCount} measured ${label} items on ${floor}.`,
      );
    counts.set(floor, count);
    schedules.set(floor, schedule);
    return { floor, inputs: { ...inputs, [countKey]: String(total) } };
  });
  return { measuredRows, schedules };
}

export function boqBathroomSchedules(
  rows: readonly FloorInput[],
  parse: (value: string) => readonly unknown[],
) {
  return readSizeSchedules(
    rows,
    (entry) => (entry.split(/[×xX*]/).length === 2 ? parse(entry).length : 0),
    'count_bathrooms',
    'bathroomSchedule',
    'bathroom',
    'length × width',
    300,
    50,
  );
}

export function boqOpeningSchedules(
  rows: readonly FloorInput[],
  parse: OpeningParser,
) {
  const countOpening = (entry: string) =>
    entry.split(/[×xX*]/).length === 3 ? (parse(entry)[0]?.count ?? 0) : 0;
  const format = 'quantity × width × height';
  const windows = readSizeSchedules(
    rows,
    countOpening,
    'count_windows',
    'windowSchedule',
    'window',
    format,
  );
  let measuredRows = windows.measuredRows;
  type DoorSchedules = Partial<
    Record<(typeof doorOpeningFields)[number][0], string>
  >;
  const doorSizes = new Map<string, DoorSchedules>();
  for (const [key, label] of doorOpeningFields) {
    const doors = readSizeSchedules(
      measuredRows,
      countOpening,
      'count_' + key,
      key + 'Schedule',
      label.toLowerCase(),
      format,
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
