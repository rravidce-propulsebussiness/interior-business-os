import type { Command, Entry, ExactReceipt, Scope, State } from './outbox.ts';
import {
  cancelUndispatched,
  claim,
  confirm,
  holdUnknown,
  newEntry,
  retryProvenUncommitted,
  sameOriginal,
  sameScope,
} from './outbox.ts';

type Value = string | number | null;
export interface SqlDriver {
  exec(sql: string): Promise<void>;
  get<T>(sql: string, ...params: Value[]): Promise<T | null>;
}

type Row = {
  user_id: string;
  organization_id: string;
  id: string;
  operation: string;
  body: string;
  state: State;
  attempts: number;
  next_attempt_at: number;
  receipt: string | null;
};

export const outboxSchema = `
CREATE TABLE IF NOT EXISTS v3_outbox (
  user_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  id TEXT NOT NULL,
  operation TEXT NOT NULL,
  body TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued','sending','unknown','confirmed','rejected','cancelled')),
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL CHECK (next_attempt_at >= 0),
  receipt TEXT,
  PRIMARY KEY (user_id, organization_id, id),
  CHECK ((state = 'confirmed' AND receipt IS NOT NULL) OR (state <> 'confirmed' AND receipt IS NULL))
);
CREATE INDEX IF NOT EXISTS v3_outbox_ready
  ON v3_outbox (user_id, organization_id, state, next_attempt_at, id);
`;

function decode(row: Row): Entry {
  return {
    scope: { userId: row.user_id, organizationId: row.organization_id },
    id: row.id,
    operation: row.operation,
    body: row.body,
    state: row.state,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    receipt: row.receipt,
  };
}

// An authenticated, isolated database owner must supply the driver and scope.
// This repository never grants permissions or verifies a server receipt itself.
export function createSqliteOutbox(db: SqlDriver, scope: Scope) {
  const bound = { ...scope };
  const key = (id: string) => [bound.userId, bound.organizationId, id];
  async function get(id: string): Promise<Entry | null> {
    const row = await db.get<Row>(
      'SELECT * FROM v3_outbox WHERE user_id = ? AND organization_id = ? AND id = ?',
      ...key(id),
    );
    return row ? decode(row) : null;
  }
  async function change(
    id: string,
    transition: (entry: Entry) => Entry,
  ): Promise<Entry> {
    const before = await get(id);
    if (!before) throw new Error('Command not found');
    const after = transition(before);
    if (after === before) return before;
    if (!sameOriginal(before, after)) throw new Error('Original changed');
    const row = await db.get<Row>(
      `UPDATE v3_outbox SET state = ?, attempts = ?, next_attempt_at = ?, receipt = ?
       WHERE user_id = ? AND organization_id = ? AND id = ?
         AND state = ? AND attempts = ? AND next_attempt_at = ? AND receipt IS ?
       RETURNING *`,
      after.state,
      after.attempts,
      after.nextAttemptAt,
      after.receipt,
      ...key(id),
      before.state,
      before.attempts,
      before.nextAttemptAt,
      before.receipt,
    );
    if (!row) throw new Error('Concurrent command change; reload before retry');
    return decode(row);
  }
  function assertAttempt(entry: Entry, attempt: number): void {
    if (entry.attempts !== attempt) throw new Error('Stale dispatch attempt');
  }
  return {
    initialize: () => db.exec(outboxSchema),
    get,
    async enqueue(command: Command): Promise<Entry> {
      if (!sameScope(command.scope, bound)) throw new Error('Scope mismatch');
      const entry = newEntry(command);
      const row = await db.get<Row>(
        `INSERT INTO v3_outbox
         (user_id, organization_id, id, operation, body, state, attempts, next_attempt_at, receipt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING *`,
        ...key(entry.id),
        entry.operation,
        entry.body,
        entry.state,
        entry.attempts,
        entry.nextAttemptAt,
        entry.receipt,
      );
      if (row) return decode(row);
      const existing = await get(entry.id);
      if (!existing || !sameOriginal(existing, entry)) {
        throw new Error('Command identity already used by another original');
      }
      return existing;
    },
    async next(now: number): Promise<Entry | null> {
      if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid time');
      const row = await db.get<Row>(
        `SELECT * FROM v3_outbox WHERE user_id = ? AND organization_id = ?
         AND state = 'queued' AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 1`,
        bound.userId,
        bound.organizationId,
        now,
      );
      return row ? decode(row) : null;
    },
    claim: (id: string, now: number) => change(id, (entry) => claim(entry, bound, now)),
    hold: (id: string, attempt: number) =>
      change(id, (entry) => {
        assertAttempt(entry, attempt);
        return holdUnknown(entry);
      }),
    retryProvenUncommitted: (id: string, attempt: number, now: number) =>
      change(id, (entry) => {
        assertAttempt(entry, attempt);
        return retryProvenUncommitted(entry, now);
      }),
    cancel: (id: string) => change(id, cancelUndispatched),
    confirm: (receipt: ExactReceipt) => change(receipt.id, (entry) => confirm(entry, receipt)),
  };
}
