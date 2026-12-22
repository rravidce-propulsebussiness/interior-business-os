type Row = Record<string, unknown>;
const visible = new Set([
  'id',
  'project_id',
  'title',
  'name',
  'number',
  'plan_number',
  'request_number',
  'version',
  'status',
  'description',
  'kind',
  'quantity',
  'unit',
  'completion_percentage',
  'planned_start',
  'planned_end',
  'actual_start',
  'actual_end',
  'priority',
  'block_reason',
  'reason',
  'notes',
  'resolution',
  'verification',
  'created_at',
]);

// Refuse partial, shifted or oversized reads. A truncated register would
// incorrectly turn missing pages into deletions during reconciliation.
export async function collectRegister(
  read: (page: number) => Promise<{ rows: Row[]; page: number; total: number }>,
  fields: ReadonlySet<string> = visible,
) {
  const records: Row[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  for (let page = 1; page <= 20; page++) {
    const result = await read(page);
    total ??= result.total;
    if (
      result.page !== page ||
      result.total !== total ||
      total > 500 ||
      result.rows.length !== Math.min(25, total - records.length)
    )
      throw Error('Register changed during sync');
    for (const row of result.rows) {
      if (typeof row.id !== 'string' || !row.id || seen.has(row.id))
        throw Error('Invalid register record');
      seen.add(row.id);
      records.push(
        Object.fromEntries(
          Object.entries(row).filter(
            ([key, value]) =>
              fields.has(key) &&
              (typeof value === 'number' || typeof value === 'string'),
          ),
        ),
      );
    }
    if (records.length === total) return records;
  }
  throw Error('Register exceeds local limit');
}
