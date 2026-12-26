import type { WorkspaceData } from './workspace-types.ts';

export const maxFloors = 18;

export function appendFloor(
  rows: WorkspaceData[],
  copyIndex?: number,
): WorkspaceData[] {
  if (rows.length >= maxFloors) return rows;
  const source = copyIndex === undefined ? undefined : rows[copyIndex];
  if (copyIndex !== undefined && !source) return rows;
  const names = new Set(
    rows.map((row) => String(row.name ?? '').trim().toLowerCase()),
  );
  let number = rows.length + 1;
  while (names.has(`floor ${number}`)) number++;
  return [
    ...rows,
    {
      name: `Floor ${number}`,
      lengthFeet: source ? (source.lengthFeet ?? '') : '40',
      widthFeet: source ? (source.widthFeet ?? '') : '30',
      heightFeet: source ? (source.heightFeet ?? '') : '10',
      ratePerSqft: source ? (source.ratePerSqft ?? '') : '1800',
    },
  ];
}

export function removeFloor(rows: WorkspaceData[], index: number) {
  return rows.length > 1 ? rows.filter((_, i) => i !== index) : rows;
}
