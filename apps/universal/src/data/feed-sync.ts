import { assertDomain } from './record-store.ts';
import type {
  Cursor,
  Domain,
  ProjectionStore,
  VerifiedDelta,
  VerifiedSnapshot,
} from './record-store.ts';

// The transport must verify server authority and envelope integrity before returning any variant.
// No production transport is supplied here; the existing directory decoder is not a feed verifier.
export type FeedResponse =
  | { kind: 'snapshot'; snapshot: VerifiedSnapshot }
  | { kind: 'delta'; delta: VerifiedDelta }
  | { kind: 'unchanged' }
  | { kind: 'revoked' }
  | { kind: 'error'; retryable: boolean };
export interface FeedTransport {
  fetch(
    domain: Domain,
    cursor: Cursor | null,
    forceSnapshot: boolean,
  ): Promise<FeedResponse>;
}
export interface FeedSyncPolicy {
  active(): boolean;
  enabled(): boolean;
  online(): boolean;
  mayRead(domain: Domain): boolean;
  now(): number;
  // Synchronous, permanent retirement of the captured authorization/session handle, including UI.
  retire(): void;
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

export function createFeedSynchronizer(
  store: ProjectionStore,
  transport: FeedTransport,
  policy: FeedSyncPolicy,
) {
  const inflight = new Set<Domain>();
  const failures = new Map<Domain, { count: number; nextAt: number }>();
  let revoked = false;
  function available(domain: Domain): boolean {
    return (
      !revoked &&
      policy.active() &&
      policy.enabled() &&
      policy.online() &&
      policy.mayRead(domain)
    );
  }
  function guard(domain: Domain): () => void {
    return () => {
      if (!available(domain)) throw new Error('Feed scope is not active');
    };
  }
  function recordFailure(domain: Domain): void {
    const count = Math.min((failures.get(domain)?.count ?? 0) + 1, 10);
    failures.set(domain, {
      count,
      nextAt:
        policy.now() +
        Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (count - 1)),
    });
  }
  function assertResponseDomain(response: FeedResponse, domain: Domain): void {
    if (
      (response.kind === 'snapshot' && response.snapshot.domain !== domain) ||
      (response.kind === 'delta' && response.delta.domain !== domain)
    )
      throw new Error('Feed response domain mismatch');
  }
  async function revoke(domain: Domain): Promise<FeedSyncResult> {
    revoked = true;
    // The store retires synchronously before returning its cleanup promise. The caller must also
    // retire its authority; clearing rows alone would allow another in-flight response to repopulate.
    let authorityFailure: unknown;
    try {
      policy.retire();
    } catch (error) {
      authorityFailure = error;
    }
    try {
      await store.revoke();
      if (authorityFailure) throw authorityFailure;
      failures.clear();
      return 'revoked';
    } catch {
      recordFailure(domain);
      return 'error';
    }
  }
  return {
    nextAllowedAt: (domain: Domain): number =>
      failures.get(domain)?.nextAt ?? 0,
    resetBackoff(domain?: Domain): void {
      if (domain) failures.delete(domain);
      else failures.clear();
    },
    async refresh(
      domain: Domain,
      opts?: { forceSnapshot?: boolean; ignoreBackoff?: boolean },
    ): Promise<FeedSyncResult> {
      assertDomain(domain);
      if (!available(domain)) return 'blocked';
      if (inflight.has(domain)) return 'busy';
      const gate = failures.get(domain);
      if (!opts?.ignoreBackoff && gate && policy.now() < gate.nextAt)
        return 'blocked';
      inflight.add(domain);
      try {
        const cursor = await store.cursor(domain);
        if (!available(domain)) return 'blocked';
        const forceSnapshot = opts?.forceSnapshot === true || cursor === null;
        const response = await transport.fetch(domain, cursor, forceSnapshot);
        if (!policy.active() || revoked) return 'blocked';
        if (response.kind === 'revoked') return revoke(domain);
        if (!available(domain)) return 'blocked';
        assertResponseDomain(response, domain);
        if (response.kind === 'error') {
          if (response.retryable) recordFailure(domain);
          return 'error';
        }
        if (response.kind === 'unchanged') {
          if (forceSnapshot) {
            recordFailure(domain);
            return 'error';
          }
          failures.delete(domain);
          return 'unchanged';
        }
        if (response.kind === 'snapshot') {
          await store.replaceSnapshot(response.snapshot, guard(domain));
          failures.delete(domain);
          return 'snapshot';
        }
        if (forceSnapshot)
          throw new Error(
            'A complete snapshot is required before applying a delta',
          );
        try {
          await store.applyDelta(response.delta, guard(domain));
          failures.delete(domain);
          return 'updated';
        } catch (error) {
          if (!available(domain)) return 'blocked';
          // A storage outage or malformed envelope is not a stale checkpoint. Retry read recovery
          // only for an actual cursor/CAS race, and use the current cursor rather than the old fetch.
          if (
            !(error instanceof Error) ||
            !/Stale feed checkpoint|Concurrent domain projection/.test(
              error.message,
            )
          )
            throw error;
          const freshCursor = await store.cursor(domain);
          if (!available(domain)) return 'blocked';
          const fallback = await transport.fetch(domain, freshCursor, true);
          if (!policy.active() || revoked) return 'blocked';
          if (fallback.kind === 'revoked') return revoke(domain);
          if (!available(domain)) return 'blocked';
          assertResponseDomain(fallback, domain);
          if (fallback.kind !== 'snapshot')
            throw new Error(
              'Snapshot recovery did not return a complete projection',
            );
          await store.replaceSnapshot(fallback.snapshot, guard(domain));
          failures.delete(domain);
          return 'snapshot';
        }
      } catch {
        if (!available(domain)) return 'blocked';
        recordFailure(domain);
        return 'error';
      } finally {
        inflight.delete(domain);
      }
    },
  };
}
