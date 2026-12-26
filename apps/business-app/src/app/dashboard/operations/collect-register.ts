import { completePages } from '../../../lib/mobile-pages';
type Row = Record<string, unknown>;
export const visible = new Set([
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
  const rows = await completePages(read);
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).filter(
        ([key, value]) =>
          fields.has(key) &&
          (typeof value === 'number' || typeof value === 'string'),
      ),
    ),
  );
}
