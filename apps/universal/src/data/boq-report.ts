import type { QuotationBoqResult } from '@business-os/core/construction-boq';
import type { DocumentSection } from '../platform/device-types.ts';

// Keep the calculation engine's procurement totals. Adding rounded work-item
// weights would lose shared offcuts and produce a different order.
export function boqSections(
  result: NonNullable<ReturnType<typeof readableBoq>>,
): DocumentSection[] {
  const sections: DocumentSection[] = [
    {
      heading: 'Floor schedule',
      columns: ['Floor', 'Area (sqft)', 'Height (ft)'],
      rows: result.floors.map((floor) => [
        floor.name,
        floor.areaSqft,
        floor.heightFeet + (floor.heightAssumed ? ' (assumed)' : ''),
      ]),
    },
  ];
  if (result.steel.length)
    sections.push({
      heading: 'Steel by diameter',
      columns: ['Diameter (mm)', 'Weight (kg)', 'Rods'],
      rows: result.steel.map(({ diameter, kg, bars }) => [diameter, kg, bars]),
    });
  if (result.warnings.length)
    sections.push({
      heading: 'Review before use',
      columns: ['Calculation warnings'],
      rows: result.warnings.map((warning) => [warning]),
    });
  const rows: (string | number)[][] = [];
  for (const line of result.lines) {
    const item = line.section + ' · ' + line.name;
    for (const output of line.outputs)
      rows.push([
        item,
        output.name,
        Number(output.quantity.toFixed(3)) + ' ' + output.unit,
        output.order ?? '',
      ]);
    if (line.notes || !line.outputs.length)
      rows.push([item, 'Notes', '', line.notes || 'No quantities generated']);
  }
  for (let start = 0; start < rows.length; start += 2000)
    sections.push({
      heading: start ? 'Quantities continued' : 'Work quantities',
      columns: ['Work item', 'Output', 'Quantity', 'Order or notes'],
      rows: rows.slice(start, start + 2000),
    });
  return sections;
}

// Previously persisted JSON can be incomplete. Validate every displayed field
// before creating UI nodes or formatting numeric outputs.
export function readableBoq(value: unknown) {
  const result = value as Partial<QuotationBoqResult> | null;
  if (
    !result ||
    !Array.isArray(result.floors) ||
    !result.floors.length ||
    !result.floors.every(
      (floor) =>
        typeof floor?.name === 'string' &&
        Number.isFinite(floor.areaSqft) &&
        Number.isFinite(floor.heightFeet),
    ) ||
    !Array.isArray(result.steel) ||
    !result.steel.every(
      (row) =>
        Number.isFinite(row?.diameter) &&
        Number.isFinite(row.kg) &&
        Number.isFinite(row.bars),
    ) ||
    !Array.isArray(result.warnings) ||
    !result.warnings.every((warning) => typeof warning === 'string') ||
    !Array.isArray(result.lines) ||
    !result.lines.every(
      (line) =>
        typeof line?.id === 'string' &&
        typeof line.name === 'string' &&
        typeof line.section === 'string' &&
        typeof line.notes === 'string' &&
        Array.isArray(line.outputs) &&
        line.outputs.every(
          (output) =>
            typeof output?.name === 'string' &&
            Number.isFinite(output.quantity) &&
            typeof output.unit === 'string' &&
            (output.order === undefined || typeof output.order === 'string'),
        ),
    )
  )
    return null;
  return {
    floors: result.floors,
    steel: result.steel,
    warnings: result.warnings,
    lines: result.lines,
  };
}
