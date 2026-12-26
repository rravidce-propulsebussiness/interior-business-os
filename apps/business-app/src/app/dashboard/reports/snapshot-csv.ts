import { reportCsv } from '@business-os/core/automation';
export function snapshotCsv(rows: Record<string, unknown>[]) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return reportCsv(
    columns,
    rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'object' && value !== null
            ? JSON.stringify(value)
            : value,
        ]),
      ),
    ),
  );
}
