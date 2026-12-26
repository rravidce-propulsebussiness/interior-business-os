import type { Entry, ExactReceipt } from './outbox.ts';
import { sameOriginal } from './outbox.ts';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandStore,
} from './workspace-command-types.ts';

type Store = Pick<
  WorkspaceCommandStore,
  | 'isActive'
  | 'get'
  | 'next'
  | 'claim'
  | 'hold'
  | 'confirm'
  | 'retryProvenUncommitted'
>;

// Only a trusted, canonical server adapter may construct these outcomes.
// A timeout, HTTP failure, or missing receipt is not a non-commit proof.
export type DeliveryOutcome =
  | { kind: 'confirmed'; receipt: ExactReceipt }
  | { kind: 'proven-uncommitted' }
  | { kind: 'unknown' };

export interface CanonicalTransport {
  send(entry: Entry): Promise<DeliveryOutcome>;
  lookup(entry: Entry): Promise<ExactReceipt | null>;
}

export interface SyncPolicy {
  // Must become false when the captured authenticated scope is retired.
  active(): boolean;
  enabled(): boolean;
  online(): boolean;
  maySend(entry: Entry): boolean;
  mayReadReceipt(entry: Entry): boolean;
  now(): number;
}

export type WorkerResult =
  'idle' | 'busy' | 'blocked' | 'confirmed' | 'retry-scheduled' | 'unknown';

class SyncBlockedError extends Error {}

// One worker per authenticated storage owner. SQLite compare-and-swap is
// still authoritative across workers. Transport receipt verification and
// worker ownership are required before binding a real server or tenant.
export function createSyncWorker(
  store: Store,
  transport: CanonicalTransport,
  policy: SyncPolicy,
) {
  let busy = false;
  function active(): boolean {
    return policy.active() && store.isActive();
  }
  function requireActive(): void {
    if (!active())
      throw new SyncBlockedError('Synchronization scope is retired');
  }
  function available(): boolean {
    return active() && policy.enabled() && policy.online();
  }
  async function exclusive(
    run: () => Promise<WorkerResult>,
  ): Promise<WorkerResult> {
    if (busy) return 'busy';
    busy = true;
    try {
      const result = await run();
      // The durable transition may already have committed. A later owner
      // retirement still prevents publishing its result in a new UI scope.
      return active() ? result : 'blocked';
    } catch (error) {
      // Transaction guards reject before commit; retirement never turns a
      // partially completed local transition into a confirmation or a retry.
      if (
        error instanceof SyncBlockedError ||
        error instanceof WorkspaceCommandAccessError ||
        !active()
      )
        return 'blocked';
      throw error;
    } finally {
      busy = false;
    }
  }
  async function hold(entry: Entry): Promise<WorkerResult> {
    if (!active()) return 'blocked';
    const latest = await store.get(entry.id);
    if (!active()) return 'blocked';
    if (latest?.state === 'confirmed') return 'confirmed';
    if (latest?.state === 'sending' && latest.attempts === entry.attempts) {
      await store.hold(entry.id, entry.attempts, requireActive);
    }
    return 'unknown';
  }
  return {
    drainOne: () =>
      exclusive(async () => {
        if (!available()) return 'blocked';
        const queued = await store.next(policy.now());
        if (!available()) return 'blocked';
        if (!queued) return 'idle';
        if (!policy.maySend(queued)) return 'blocked';
        const entry = await store.claim(queued.id, policy.now(), () => {
          if (!available() || !policy.maySend(queued))
            throw new SyncBlockedError('Command dispatch is unavailable');
        });
        // Recheck authority and connectivity after the asynchronous claim.
        // If lost, leave a conservative hold, never a guessed success.
        if (!available() || !policy.maySend(entry)) return hold(entry);
        let outcome: DeliveryOutcome;
        try {
          outcome = await transport.send(entry);
        } catch {
          return hold(entry);
        }
        // The same guard runs inside the durable transition and before COMMIT.
        if (!active()) return 'blocked';
        if (
          outcome.kind === 'confirmed' &&
          sameOriginal(entry, outcome.receipt) &&
          outcome.receipt.receipt.length
        ) {
          await store.confirm(outcome.receipt, requireActive);
          return 'confirmed';
        }
        if (outcome.kind === 'proven-uncommitted') {
          await store.retryProvenUncommitted(
            entry.id,
            entry.attempts,
            policy.now(),
            requireActive,
          );
          return 'retry-scheduled';
        }
        return hold(entry);
      }),
    // Receipt recovery is read-only on the server. Missing/invalid receipts
    // remain unresolved, including after a process interruption.
    recover: (id: string) =>
      exclusive(async () => {
        if (!available()) return 'blocked';
        const entry = await store.get(id);
        if (!available()) return 'blocked';
        if (!entry || !['sending', 'unknown'].includes(entry.state))
          return 'idle';
        if (!policy.mayReadReceipt(entry)) return 'blocked';
        let receipt: ExactReceipt | null;
        try {
          receipt = await transport.lookup(entry);
        } catch {
          return active() ? 'unknown' : 'blocked';
        }
        if (!active() || !policy.mayReadReceipt(entry)) return 'blocked';
        if (
          !receipt ||
          !sameOriginal(entry, receipt) ||
          !receipt.receipt.length
        )
          return 'unknown';
        await store.confirm(receipt, () => {
          requireActive();
          if (!policy.mayReadReceipt(entry))
            throw new SyncBlockedError('Receipt read authority is unavailable');
        });
        return 'confirmed';
      }),
  };
}
