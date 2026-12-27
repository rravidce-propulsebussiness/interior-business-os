import { domainModules, equalCursor } from './record-store.ts';
import type {
  WorkspaceProjection,
  WorkspaceProjectionCommit,
  WorkspaceRow,
  WorkspaceWrite,
} from './workspace-types.ts';

export class WorkspaceDraftConflictError extends Error {
  readonly expectedRevision: number | null;
  readonly currentRevision: number | null;
  constructor(expected: number | null, actual: number | null) {
    super(
      'Draft changed in another editor; reload the saved draft before saving',
    );
    this.name = 'WorkspaceDraftConflictError';
    this.expectedRevision = expected;
    this.currentRevision = actual;
  }
}
export function assertDraftExpected(
  before: WorkspaceRow | null,
  expected: number | null,
): void {
  const actual = before?.revision ?? null;
  if (actual !== expected)
    throw new WorkspaceDraftConflictError(expected, actual);
}
export function assertDraftCommit(
  before: WorkspaceRow | null,
  write: Extract<WorkspaceWrite, { type: 'draft' }>,
): void {
  assertDraftExpected(before, write.expectedRevision);
  if (
    write.row.kind !== 'draft' ||
    write.row.revision !== (before?.revision ?? 0) + 1
  ) {
    throw new WorkspaceDraftConflictError(
      write.expectedRevision,
      before?.revision ?? null,
    );
  }
}

// Used by both backends within a transaction, or with a complete prepared-image CAS in IndexedDB.
export function planProjection(
  before: WorkspaceProjection,
  change: WorkspaceProjectionCommit,
): WorkspaceRow[] {
  if (!equalCursor(before.cursor, change.expected))
    throw new Error('Stale feed checkpoint; refresh before applying');
  if (change.kind === 'invalidate') return [];
  if (change.kind === 'snapshot' && equalCursor(before.cursor, change.next)) {
    const active = before.rows.filter((row) => !row.deleted);
    const incoming = new Map(change.rows.map((row) => [row.id, row]));
    if (
      active.length !== incoming.size ||
      active.some((row) => {
        const next = incoming.get(row.id);
        return (
          !next ||
          next.json !== row.json ||
          next.status !== row.status ||
          JSON.stringify(next.authorization ?? null) !==
            JSON.stringify(row.authorization ?? null)
        );
      })
    )
      throw new Error('Conflicting snapshot for the same feed revision');
    return [];
  }
  const rows = new Map(change.rows.map((row) => [row.id, row]));
  const deleted =
    change.kind === 'snapshot'
      ? before.rows.filter((row) => !rows.has(row.id)).map((row) => row.id)
      : change.deleteIds;
  for (const id of deleted)
    rows.set(id, {
      kind: 'record',
      module: domainModules[change.domain],
      id,
      status: 'deleted',
      revision: 0,
      feed: change.next,
      updatedAt: change.updatedAt,
      deleted: 1,
      json: '{}',
      ...(change.authorization
        ? {
            authorization: {
              ...before.rows.find((row) => row.id === id)?.authorization,
              ...change.authorization,
            },
          }
        : {}),
    });
  return [...rows.values()];
}
