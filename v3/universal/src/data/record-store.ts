import type { Scope } from './outbox.ts';
import { sameScope } from './outbox.ts';

export type Domain = 'lead' | 'quotation' | 'customer' | 'project' | 'invoice' | 'payment';
export type Cursor = Readonly<{ generation: string; revision: string }>;
export type RecordBody = Readonly<{ id: string; body: string }>;
export type VerifiedSnapshot = Readonly<{
  scope: Scope;
  domain: Domain;
  expected: Cursor | null;
  next: Cursor;
  records: readonly RecordBody[];
}>;
export type VerifiedDelta = VerifiedSnapshot & Readonly<{
  expected: Cursor;
  upsertIds: readonly string[];
  deleteIds: readonly string[];
}>;

type Value = string | number | null;
export interface RecordTransaction {
  run(sql: string, ...params: Value[]): Promise<void>;
  get<T>(sql: string, ...params: Value[]): Promise<T | null>;
  all<T>(sql: string, ...params: Value[]): Promise<T[]>;
}
export interface RecordDriver extends RecordTransaction {
  // Must guarantee rollback on any exception and exclusive transaction ownership.
  transaction<T>(work: (tx: RecordTransaction) => Promise<T>): Promise<T>;
}

export const recordSchema = [
  `CREATE TABLE IF NOT EXISTS v3_domain_cursor (
    user_id TEXT NOT NULL, organization_id TEXT NOT NULL, domain TEXT NOT NULL,
    generation TEXT NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY (user_id, organization_id, domain)
  )`,
  `CREATE TABLE IF NOT EXISTS v3_domain_record (
    user_id TEXT NOT NULL, organization_id TEXT NOT NULL, domain TEXT NOT NULL,
    id TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (user_id, organization_id, domain, id)
  )`,
];
const domains = new Set<Domain>(['lead', 'quotation', 'customer', 'project', 'invoice', 'payment']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revision = /^(?:0|[1-9][0-9]{0,18})$/;

function validCursor(cursor: Cursor) {
  if (!uuid.test(cursor.generation) || !revision.test(cursor.revision)) {
    throw new Error('Invalid feed cursor');
  }
}
function equalCursor(a: Cursor | null, b: Cursor | null): boolean {
  if (!a || !b) return a === b;
  return a.generation === b.generation && a.revision === b.revision;
}
function exactIds(ids: readonly string[]): Set<string> {
  const set = new Set(ids);
  if (set.size !== ids.length || ids.some((id) => !uuid.test(id))) {
    throw new Error('Invalid or duplicate record identity');
  }
  return set;
}

// Stores only server-authorized projections. The caller must verify the entire
// snapshot or delta, membership, record scope and content before calling this
// repository. JSON bodies are opaque projections, not the domain schema.
export function createRecordStore(db: RecordDriver, scope: Scope) {
  const owner = { ...scope };
  function key(domain: Domain): Value[] {
    if (!domains.has(domain)) throw new Error('Invalid domain');
    return [owner.userId, owner.organizationId, domain];
  }
  function validate(batch: VerifiedSnapshot) {
    if (!sameScope(batch.scope, owner)) throw new Error('Scope mismatch');
    key(batch.domain);
    validCursor(batch.next);
    if (batch.expected) validCursor(batch.expected);
    const ids = exactIds(batch.records.map((row) => row.id));
    for (const record of batch.records) {
      const body: unknown = JSON.parse(record.body);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new Error('Invalid record projection');
      }
    }
    return ids;
  }
  const cursor = (tx: RecordTransaction, domain: Domain) => tx.get<Cursor>(
    'SELECT generation, revision FROM v3_domain_cursor WHERE user_id = ? AND organization_id = ? AND domain = ?',
    ...key(domain),
  );
  async function assertCurrent(tx: RecordTransaction, batch: VerifiedSnapshot) {
    if (!equalCursor(await cursor(tx, batch.domain), batch.expected)) {
      throw new Error('Stale feed checkpoint; refresh before applying');
    }
  }
  async function write(tx: RecordTransaction, batch: VerifiedSnapshot) {
    for (const record of batch.records) {
      await tx.run(
        `INSERT INTO v3_domain_record (user_id, organization_id, domain, id, body)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, organization_id, domain, id)
         DO UPDATE SET body = excluded.body`,
        ...key(batch.domain), record.id, record.body,
      );
    }
    await tx.run(
      `INSERT INTO v3_domain_cursor (user_id, organization_id, domain, generation, revision)
       VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, organization_id, domain)
       DO UPDATE SET generation = excluded.generation, revision = excluded.revision`,
      ...key(batch.domain), batch.next.generation, batch.next.revision,
    );
  }
  return {
    async initialize() {
      await db.transaction(async (tx) => {
        for (const sql of recordSchema) await tx.run(sql);
      });
    },
    cursor: (domain: Domain) => cursor(db, domain),
    // A complete snapshot is required to initialize or rotate a generation.
    replaceSnapshot: async (batch: VerifiedSnapshot) => {
      validate(batch);
      if (batch.expected?.generation === batch.next.generation &&
          BigInt(batch.next.revision) < BigInt(batch.expected.revision)) {
        throw new Error('Snapshot revision moved backwards');
      }
      await db.transaction(async (tx) => {
        await assertCurrent(tx, batch);
        await tx.run('DELETE FROM v3_domain_record WHERE user_id = ? AND organization_id = ? AND domain = ?', ...key(batch.domain));
        await write(tx, batch);
      });
    },
    applyDelta: async (batch: VerifiedDelta) => {
      const bodies = validate(batch);
      const upserts = exactIds(batch.upsertIds);
      const deletes = exactIds(batch.deleteIds);
      if (batch.expected.generation !== batch.next.generation ||
          BigInt(batch.next.revision) < BigInt(batch.expected.revision) ||
          ((upserts.size || deletes.size) && batch.next.revision === batch.expected.revision) ||
          upserts.size !== bodies.size || [...upserts].some((id) => !bodies.has(id) || deletes.has(id))) {
        throw new Error('Incomplete or inconsistent delta');
      }
      await db.transaction(async (tx) => {
        await assertCurrent(tx, batch);
        for (const id of deletes) {
          await tx.run('DELETE FROM v3_domain_record WHERE user_id = ? AND organization_id = ? AND domain = ? AND id = ?', ...key(batch.domain), id);
        }
        await write(tx, batch);
      });
    },
    // Only called when current authority proves the domain cache must be retired.
    // Does not touch unfinished forms or the durable transaction outbox.
    invalidate: (domain: Domain) => db.transaction(async (tx) => {
      await tx.run('DELETE FROM v3_domain_record WHERE user_id = ? AND organization_id = ? AND domain = ?', ...key(domain));
      await tx.run('DELETE FROM v3_domain_cursor WHERE user_id = ? AND organization_id = ? AND domain = ?', ...key(domain));
    }),
    page: (domain: Domain, after: string | null, limit = 50) => {
      if ((after !== null && !uuid.test(after)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
        throw new Error('Invalid local page bounds');
      }
      return db.all<RecordBody>(
        'SELECT id, body FROM v3_domain_record WHERE user_id = ? AND organization_id = ? AND domain = ? AND id > ? ORDER BY id LIMIT ?',
        ...key(domain), after ?? '', limit,
      );
    },
  };
}
