import type { Cursor, Domain, VerifiedDelta, VerifiedSnapshot, createRecordStore } from './record-store.ts';

type RecordStore = ReturnType<typeof createRecordStore>;

export type FeedResponse =
  | { kind: 'snapshot'; snapshot: VerifiedSnapshot }
  | { kind: 'delta'; delta: VerifiedDelta }
  | { kind: 'unchanged' }
  | { kind: 'revoked' }
  | { kind: 'error'; retryable: boolean };

export interface FeedTransport {
  fetch(domain: Domain, cursor: Cursor | null, forceSnapshot: boolean): Promise<FeedResponse>;
}

export interface FeedSyncPolicy {
  active(): boolean;
  enabled(): boolean;
  online(): boolean;
  mayRead(domain: Domain): boolean;
  now(): number;
}

export type FeedSyncResult =
  | 'busy'
  | 'blocked'
  | 'unchanged'
  | 'updated'
  | 'snapshot'
  | 'revoked'
  | 'error';

const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;

// Coordinates incremental domain-feed synchronization against one scoped
// createRecordStore instance. Never writes after scope retirement or revocation.
export function createFeedSynchronizer(
  store: RecordStore,
  transport: FeedTransport,
  policy: FeedSyncPolicy,
) {
  const inflight = new Set<Domain>();
  const failures = new Map<Domain, { count: number; nextAt: number }>();

  function available(domain: Domain): boolean {
    return policy.active() && policy.enabled() && policy.online() && policy.mayRead(domain);
  }

  function recordFailure(domain: Domain): void {
    const prev = failures.get(domain)?.count ?? 0;
    const count = Math.min(prev + 1, 10);
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * (2 ** (count - 1)));
    failures.set(domain, { count, nextAt: policy.now() + delay });
  }

  function clearFailure(domain: Domain): void {
    failures.delete(domain);
  }

  return {
    nextAllowedAt: (domain: Domain): number => failures.get(domain)?.nextAt ?? 0,
    resetBackoff: (domain?: Domain): void => {
      if (domain) failures.delete(domain);
      else failures.clear();
    },
    async refresh(domain: Domain, opts?: { forceSnapshot?: boolean; ignoreBackoff?: boolean }): Promise<FeedSyncResult> {
      if (!available(domain)) return 'blocked';
      if (inflight.has(domain)) return 'busy';
      const gate = failures.get(domain);
      if (!opts?.ignoreBackoff && gate && policy.now() < gate.nextAt) return 'blocked';

      inflight.add(domain);
      try {
        const cursor = await store.cursor(domain);
        if (!available(domain)) return 'blocked';

        let response: FeedResponse;
        try {
          response = await transport.fetch(domain, cursor, opts?.forceSnapshot === true || cursor === null);
        } catch {
          if (policy.active()) recordFailure(domain);
          return 'error';
        }

        // Recheck session/grant/connectivity after async transport before mutating storage.
        if (!policy.active()) return 'blocked';
        if (response.kind === 'revoked') {
          await store.invalidate(domain);
          clearFailure(domain);
          return 'revoked';
        }
        if (!available(domain)) return 'blocked';

        if (response.kind === 'unchanged') {
          clearFailure(domain);
          return 'unchanged';
        }
        if (response.kind === 'error') {
          if (response.retryable) recordFailure(domain);
          return 'error';
        }
        if (response.kind === 'snapshot') {
          await store.replaceSnapshot(response.snapshot);
          clearFailure(domain);
          return 'snapshot';
        }
        try {
          await store.applyDelta(response.delta);
          clearFailure(domain);
          return 'updated';
        } catch {
          // Stale checkpoint or cursor mismatch: request one authoritative full snapshot.
          if (!available(domain)) return 'blocked';
          const fallback = await transport.fetch(domain, cursor, true);
          if (!policy.active()) return 'blocked';
          if (fallback.kind === 'revoked') {
            await store.invalidate(domain);
            clearFailure(domain);
            return 'revoked';
          }
          if (!available(domain) || fallback.kind !== 'snapshot') {
            recordFailure(domain);
            return 'error';
          }
          await store.replaceSnapshot(fallback.snapshot);
          clearFailure(domain);
          return 'snapshot';
        }
      } finally {
        inflight.delete(domain);
      }
    },
  };
}
