import type { createReportingRepository } from '@business-os/database/reporting';

type ReadSnapshot = ReturnType<typeof createReportingRepository>['snapshot'];
type Snapshot = Awaited<ReturnType<ReadSnapshot>>;
type Entry = { id: string; kind: Snapshot['kind']; createdAt: string };

// Each row travels through the normal record inventory. Never truncate tables
// or attach a previous body when the current authorization read fails.
export async function savedReportBodies(
  saved: Entry[],
  allowedKinds: readonly string[],
  canExport: boolean,
  read: ReadSnapshot,
) {
  if (!canExport) return [];
  const entries = saved
    .filter((item) => allowedKinds.includes(item.kind))
    .slice(0, 5);
  const snapshots = await Promise.all(
    entries.map(async (item) => {
      try {
        const value = await read(item.id);
        if (
          value.id !== item.id ||
          value.kind !== item.kind ||
          value.data.kind !== item.kind ||
          value.created_at !== item.createdAt
        )
          return null;
        const { basis, summary, aging, rows, dimensions } = value.data;
        return {
          id: item.id,
          kind: item.kind,
          created_at: item.createdAt,
          data: { basis, summary, aging, rows, dimensions },
        };
      } catch {
        return null;
      }
    }),
  );
  let remaining = 768 * 1024;
  return entries.map((item, i) => {
    const snapshot = snapshots[i];
    if (!snapshot) return item;
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
    if (bytes > 256 * 1024 || bytes > remaining) return item;
    remaining -= bytes;
    return { ...item, snapshot };
  });
}
