import type { Scope } from './outbox.ts';
import { sameScope } from './outbox.ts';
import type { ScopedWorkspaceStore } from './workspace-types.ts';
import type { WorkspaceTarget } from './workspace-authority.ts';

export type Domain =
  'lead' | 'quotation' | 'customer' | 'project' | 'invoice' | 'payment';
export type Cursor = Readonly<{ generation: string; revision: string }>;
export type RecordBody = Readonly<{
  id: string;
  body: string;
  target?: WorkspaceTarget;
}>;
// These names describe the caller's obligation. A TypeScript type is not proof of authorization.
// A production adapter must verify the complete envelope, scope, membership and projection before use.
export type VerifiedSnapshot = Readonly<{
  scope: Scope;
  domain: Domain;
  // Required for verified access. A trusted adapter supplies these from the authenticated envelope.
  authorityFingerprint?: string;
  projection?: string;
  expected: Cursor | null;
  next: Cursor;
  records: readonly RecordBody[];
}>;
export type VerifiedDelta = VerifiedSnapshot &
  Readonly<{
    expected: Cursor;
    upsertIds: readonly string[];
    deleteIds: readonly string[];
  }>;

export interface ProjectionStore {
  cursor(domain: Domain): Promise<Cursor | null>;
  // guard is repeated inside the storage transaction, immediately before commit.
  replaceSnapshot(batch: VerifiedSnapshot, guard?: () => void): Promise<void>;
  applyDelta(batch: VerifiedDelta, guard?: () => void): Promise<void>;
  invalidate(domain: Domain, guard?: () => void): Promise<void>;
  page(
    domain: Domain,
    after: string | null,
    limit?: number,
  ): Promise<RecordBody[]>;
  // Retires this captured scope immediately, rejects late work and clears confirmed caches.
  // Drafts and immutable commands are preserved for an explicitly re-authorized recovery flow.
  revoke(): Promise<void>;
}

export const domainModules: Readonly<Record<Domain, string>> = Object.freeze({
  lead: 'leads',
  quotation: 'quotations',
  customer: 'customers',
  project: 'projects',
  invoice: 'invoices',
  payment: 'payments',
});
const domains = new Set<Domain>(Object.keys(domainModules) as Domain[]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revision = /^(?:0|[1-9][0-9]{0,18})$/;

export function assertDomain(domain: Domain): void {
  if (!domains.has(domain)) throw new Error('Invalid domain');
}
export function domainForModule(module: string): Domain | null {
  return (
    (Object.keys(domainModules) as Domain[]).find(
      (domain) => domainModules[domain] === module,
    ) ?? null
  );
}
export function validateCursor(cursor: Cursor): void {
  if (
    !cursor ||
    typeof cursor.generation !== 'string' ||
    typeof cursor.revision !== 'string' ||
    !uuid.test(cursor.generation) ||
    !revision.test(cursor.revision)
  ) {
    throw new Error('Invalid feed cursor');
  }
}
export function equalCursor(a: Cursor | null, b: Cursor | null): boolean {
  return a === null || b === null
    ? a === b
    : a.generation === b.generation && a.revision === b.revision;
}
function exactIds(ids: readonly string[]): Set<string> {
  if (!Array.isArray(ids) || ids.length > 10_000)
    throw new Error('Invalid feed identities');
  const set = new Set(ids);
  if (
    set.size !== ids.length ||
    ids.some((id) => typeof id !== 'string' || !uuid.test(id))
  ) {
    throw new Error('Invalid or duplicate record identity');
  }
  return set;
}
export function validateSnapshot(
  batch: VerifiedSnapshot,
  scope: Scope,
): Set<string> {
  if (!sameScope(batch.scope, scope)) throw new Error('Scope mismatch');
  assertDomain(batch.domain);
  validateCursor(batch.next);
  if (batch.expected !== null) validateCursor(batch.expected);
  if (!Array.isArray(batch.records) || batch.records.length > 10_000)
    throw new Error('Invalid snapshot size');
  const ids = exactIds(batch.records.map((row) => row.id));
  for (const record of batch.records) {
    if (typeof record.body !== 'string' || record.body.length > 1_048_576)
      throw new Error('Invalid projection size');
    const body: unknown = JSON.parse(record.body);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error('Invalid record projection');
  }
  if (
    batch.expected?.generation === batch.next.generation &&
    BigInt(batch.next.revision) < BigInt(batch.expected.revision)
  ) {
    throw new Error('Snapshot revision moved backwards');
  }
  return ids;
}
export function validateDelta(batch: VerifiedDelta, scope: Scope): void {
  const bodies = validateSnapshot(batch, scope);
  const upserts = exactIds(batch.upsertIds);
  const deletes = exactIds(batch.deleteIds);
  if (
    !batch.expected ||
    batch.expected.generation !== batch.next.generation ||
    BigInt(batch.next.revision) < BigInt(batch.expected.revision) ||
    ((upserts.size || deletes.size) &&
      equalCursor(batch.next, batch.expected)) ||
    upserts.size !== bodies.size ||
    [...upserts].some((id) => !bodies.has(id) || deletes.has(id))
  ) {
    throw new Error('Incomplete or inconsistent delta');
  }
}
export function validateProjectionPage(
  domain: Domain,
  after: string | null,
  limit: number,
): void {
  assertDomain(domain);
  if (
    (after !== null && (typeof after !== 'string' || !uuid.test(after))) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    throw new Error('Invalid local page bounds');
}

// Compatibility facade for the incoming projection contracts. It opens no database and owns no
// independent cache: all reads, writes, drafts, cursor checks and retirement use the shared store.
export function createRecordStore(
  workspace: ScopedWorkspaceStore,
): ProjectionStore & { initialize(): Promise<void> } {
  return {
    initialize: async () => {
      if (!workspace.isActive()) throw new Error('Workspace scope is closed');
    },
    cursor: (domain) => workspace.cursor(domain),
    replaceSnapshot: (batch, guard) => workspace.replaceSnapshot(batch, guard),
    applyDelta: (batch, guard) => workspace.applyDelta(batch, guard),
    invalidate: (domain, guard) => workspace.invalidate(domain, guard),
    page: (domain, after, limit) => workspace.page(domain, after, limit),
    revoke: () => workspace.revoke(),
  };
}
