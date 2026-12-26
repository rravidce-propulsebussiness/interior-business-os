import type { Command, Entry, ExactReceipt, Scope, State } from './outbox.ts';
import type {
  WorkspaceSqlDriver,
  WorkspaceSqlExecutor,
} from './workspace-sqlite.ts';
import type { ScopedWorkspaceStore } from './workspace-types.ts';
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

// The transaction must use the workspace's private, serialized keyed connection
// and invoke its guard again before COMMIT. A two-method autocommit driver is unsafe.
// Retirement before COMMIT dispatch rolls back; a commit already dispatched may
// finish. The retired owner remains unreadable. Node tests are not native device proof.
export type SqlDriver = Pick<WorkspaceSqlDriver, 'get' | 'transaction'>;
export type OutboxOwner = Pick<
  ScopedWorkspaceStore,
  'scope' | 'mode' | 'isActive'
>;
export type OutboxGuard = () => void;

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

// Supply the same workspace owner and driver, never a second database connection.
// Owner liveness is a storage boundary, not command admission or server authorization.
// A real caller must additionally supply its captured command authority on each mutation.
export function createSqliteOutbox(db: SqlDriver, owner: OutboxOwner) {
  const bound: Scope = Object.freeze({ ...owner.scope });
  let retired = false;
  function isActive(): boolean {
    if (!retired) {
      try {
        // The admitted server capability currently covers lead-root reads only.
        // Preserve old commands without exposing them through a new read-only authority.
        // A reviewed command/recovery capability is required before verified composition.
        retired =
          owner.mode !== 'fixture' ||
          !sameScope(bound, owner.scope) ||
          owner.isActive() !== true;
      } catch {
        retired = true;
      }
    }
    return !retired;
  }
  function assertActive(): void {
    if (!isActive()) throw new Error('Outbox workspace owner is retired');
  }
  async function transaction<T>(
    work: (tx: WorkspaceSqlExecutor, check: OutboxGuard) => Promise<T>,
    authority?: OutboxGuard,
  ): Promise<T> {
    const check = () => {
      assertActive();
      authority?.();
    };
    const result = await db.transaction(async (tx) => {
      check();
      const result = await work(tx, check);
      check();
      return result;
    }, check);
    // COMMIT may already be durable. This check only hides a late result; it
    // cannot and must not pretend to roll back a dispatched native COMMIT.
    check();
    return result;
  }
  const key = (id: string) => [bound.userId, bound.organizationId, id];
  async function readRow(
    tx: Pick<WorkspaceSqlExecutor, 'get'>,
    id: string,
  ): Promise<Entry | null> {
    const row = await tx.get<Row>(
      'SELECT * FROM v3_outbox WHERE user_id = ? AND organization_id = ? AND id = ?',
      ...key(id),
    );
    return row ? decode(row) : null;
  }
  async function get(id: string): Promise<Entry | null> {
    assertActive();
    const row = await readRow(db, id);
    assertActive();
    return row;
  }
  function change(
    id: string,
    transition: (entry: Entry) => Entry,
    authority?: OutboxGuard,
  ): Promise<Entry> {
    return transaction(async (tx, check) => {
      const before = await readRow(tx, id);
      check();
      if (!before) throw new Error('Command not found');
      const after = transition(before);
      if (after === before) return before;
      if (!sameOriginal(before, after)) throw new Error('Original changed');
      const row = await tx.get<Row>(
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
      check();
      if (!row)
        throw new Error('Concurrent command change; reload before retry');
      return decode(row);
    }, authority);
  }
  function assertAttempt(entry: Entry, attempt: number): void {
    if (entry.attempts !== attempt) throw new Error('Stale dispatch attempt');
  }
  return {
    isActive,
    initialize: () => transaction((tx) => tx.exec(outboxSchema)),
    get,
    async enqueue(command: Command, authority?: OutboxGuard): Promise<Entry> {
      assertActive();
      if (!sameScope(command.scope, bound)) throw new Error('Scope mismatch');
      // Copy the caller's exact original before the transaction joins the queue.
      const entry = newEntry(command);
      return transaction(async (tx, check) => {
        const row = await tx.get<Row>(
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
        check();
        if (row) return decode(row);
        const existing = await readRow(tx, entry.id);
        if (!existing || !sameOriginal(existing, entry)) {
          throw new Error('Command identity already used by another original');
        }
        return existing;
      }, authority);
    },
    async next(now: number): Promise<Entry | null> {
      assertActive();
      if (!Number.isSafeInteger(now) || now < 0)
        throw new Error('Invalid time');
      const row = await db.get<Row>(
        `SELECT * FROM v3_outbox WHERE user_id = ? AND organization_id = ?
         AND state = 'queued' AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 1`,
        bound.userId,
        bound.organizationId,
        now,
      );
      assertActive();
      return row ? decode(row) : null;
    },
    claim: (id: string, now: number, authority?: OutboxGuard) =>
      change(id, (entry) => claim(entry, bound, now), authority),
    hold: (id: string, attempt: number, authority?: OutboxGuard) =>
      change(
        id,
        (entry) => {
          assertAttempt(entry, attempt);
          return holdUnknown(entry);
        },
        authority,
      ),
    retryProvenUncommitted: (
      id: string,
      attempt: number,
      now: number,
      authority?: OutboxGuard,
    ) =>
      change(
        id,
        (entry) => {
          assertAttempt(entry, attempt);
          return retryProvenUncommitted(entry, now);
        },
        authority,
      ),
    cancel: (id: string, authority?: OutboxGuard) =>
      change(id, cancelUndispatched, authority),
    confirm: (receipt: ExactReceipt, authority?: OutboxGuard) => {
      const captured: ExactReceipt = Object.freeze({
        scope: Object.freeze({ ...receipt.scope }),
        id: receipt.id,
        operation: receipt.operation,
        body: receipt.body,
        receipt: receipt.receipt,
      });
      return change(
        captured.id,
        (entry) => confirm(entry, captured),
        authority,
      );
    },
  };
}
