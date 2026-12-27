import type { WorkspaceData } from './workspace-types.ts';

// Match the shared BOQ engine's slab range. Reject unsupported estimates
// before its structural settings normalizer can silently clamp the input.
export function boqSlab(value: unknown) {
  if (value === undefined) return '5';
  if (
    typeof value !== 'string' ||
    !/^(?:[3-9]|10)(?:\.[0-9]{1,2})?$/.test(value) ||
    Number(value) > 10
  )
    throw Error('Use 3 to 10 inches with up to 2 decimals for the slab.');
  return value;
}

export const maxFloors = 18;

export function appendFloor(
  rows: WorkspaceData[],
  copyIndex?: number,
): WorkspaceData[] {
  if (rows.length >= maxFloors) return rows;
  const source = copyIndex === undefined ? undefined : rows[copyIndex];
  if (copyIndex !== undefined && !source) return rows;
  const names = new Set(
    rows.map((row) =>
      String(row.name ?? '')
        .trim()
        .toLowerCase(),
    ),
  );
  let number = rows.length + 1;
  while (names.has(`floor ${number}`)) number++;
  return [
    ...rows,
    {
      name: `Floor ${number}`,
      lengthFeet: source ? (source.lengthFeet ?? '') : '40',
      widthFeet: source ? (source.widthFeet ?? '') : '30',
      heightFeet: source ? (source.heightFeet ?? '') : '11',
      ratePerSqft: source ? (source.ratePerSqft ?? '') : '1800',
    },
  ];
}

export function removeFloor(rows: WorkspaceData[], index: number) {
  return rows.length > 1 ? rows.filter((_, i) => i !== index) : rows;
}

// Only transfer floor inputs. Never copy customer details, row IDs, pricing
// adjustments, or computed results into a separate BOQ draft.
export function quotationFloors(data: WorkspaceData): WorkspaceData[] {
  const { rows } = data;
  if (
    data.mode !== 'construction' ||
    !Array.isArray(rows) ||
    rows.length < 1 ||
    rows.length > maxFloors
  )
    throw new Error('Save a construction quotation with 1 to 18 floors first.');
  return rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row))
      throw new Error('Check the saved floor details.');
    if (
      (row.kind !== undefined && row.kind !== 'floor') ||
      (row.unit !== undefined && row.unit !== 'sqft')
    )
      throw new Error('Only construction floors can be copied to a BOQ.');
    const floor: WorkspaceData = {};
    for (const key of [
      'name',
      'lengthFeet',
      'widthFeet',
      'heightFeet',
      'ratePerSqft',
    ]) {
      const value = row[key];
      if (typeof value !== 'string' || !value.trim())
        throw new Error('Complete the saved floor details first.');
      floor[key] = value;
    }
    return floor;
  });
}

export function matchesFloorPreview(
  latest: { id: string; revision: number; data: WorkspaceData } | null,
  preview: {
    quotationId: string;
    revision: number;
    title: string;
    slab: string;
    rows: WorkspaceData[];
  },
) {
  if (
    !latest ||
    latest.id !== preview.quotationId ||
    latest.revision !== preview.revision ||
    String(latest.data.title || 'Local quotation') !== preview.title
  )
    return false;
  try {
    return (
      boqSlab(latest.data.slabThicknessIn) === preview.slab &&
      JSON.stringify(quotationFloors(latest.data)) ===
        JSON.stringify(preview.rows)
    );
  } catch {
    return false;
  }
}
