import type { UniversalLeadSnapshot } from '@business-os/core/universal-lead-snapshot';
import type { UniversalLeadReadV2Bootstrap } from '@business-os/core/universal-lead-read-v2';
import { sameScope } from '../data/outbox';
import type {
  ScopedWorkspaceStore,
  WorkspaceAuthority,
  WorkspaceOptions,
} from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { AuthClientError } from './errors';
import type { ScopedTokenSource } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';

// Shared only by authenticated v1/v2 transports. This module is not an issuer
// verifier: its caller must strictly decode fresh authenticated HTTP proof first.
/** An ephemeral result of this authenticated transport. It cannot be serialized
 * into a valid offline reopening grant, and grants no draft or command access. */
export type LeadReadAdmission = Readonly<{
  options: WorkspaceOptions;
  recordCount: number;
  observedAt: string;
  expiresAt: string;
  assertCurrent(): void;
  install(store: ScopedWorkspaceStore): Promise<void>;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;

export type LeadAuthorityOwner = {
  scope: SessionScope;
  lifecycle: AdmissionLifecycle;
  begin(): number;
  assertOwner(): void;
  assertLatest(ticket: number): void;
  assertAdmission(admission: LeadReadAdmission): void;
  accept(ticket: number, next: LeadReadAdmission): void;
  invalidate(): void;
  dispose(): void;
};
// One ephemeral authority owner per authentication epoch, including separate
// transport instances. This is not storage and is never used after a restart.
const authorityOwners = new WeakMap<SessionEpoch, LeadAuthorityOwner>();
export function getLeadAuthorityOwner(
  tokens: ScopedTokenSource,
  scope: SessionScope,
  lifecycle: AdmissionLifecycle,
): LeadAuthorityOwner {
  const previous = authorityOwners.get(tokens.scope);
  if (
    previous &&
    previous.scope.epoch === scope.epoch &&
    previous.scope.userId === scope.userId &&
    previous.scope.organizationId === scope.organizationId &&
    previous.lifecycle === lifecycle
  )
    return previous;
  previous?.dispose();
  let sequence = 0;
  let closed = false;
  let current: LeadReadAdmission | null = null;
  let stopScope = () => {};
  let stopLifecycle = () => {};
  const state: LeadAuthorityOwner = {
    scope,
    lifecycle,
    assertOwner() {
      if (
        closed ||
        !tokens.scope.isCurrent(scope) ||
        authorityOwners.get(tokens.scope) !== state
      )
        throw new AuthClientError('SESSION_CHANGED');
    },
    begin() {
      state.assertOwner();
      if (!lifecycle.isForeground())
        throw new AuthClientError('SESSION_CHANGED');
      return ++sequence;
    },
    assertLatest(ticket) {
      state.assertOwner();
      if (ticket !== sequence || !lifecycle.isForeground())
        throw new AuthClientError('SESSION_CHANGED');
    },
    assertAdmission(admission) {
      state.assertOwner();
      if (current !== admission || !lifecycle.isForeground())
        throw new AuthClientError('SESSION_CHANGED');
      admission.assertCurrent();
    },
    accept(ticket, next) {
      try {
        state.assertLatest(ticket);
        const old = current;
        current = null;
        old?.close();
        // Retirement callbacks may start another read. Never restore the older response.
        state.assertLatest(ticket);
        next.assertCurrent();
        current = next;
      } catch (error) {
        next.close();
        throw error;
      }
    },
    invalidate() {
      sequence++;
      const old = current;
      current = null;
      old?.close();
    },
    dispose() {
      if (closed) return;
      closed = true;
      state.invalidate();
      stopScope();
      stopLifecycle();
    },
  };
  authorityOwners.set(tokens.scope, state);
  stopScope = tokens.scope.subscribe(() => {
    if (!tokens.scope.isCurrent(scope)) state.dispose();
  });
  stopLifecycle = lifecycle.subscribe(() => state.invalidate());
  return state;
}

export function createLeadReadAdmission(
  response: UniversalLeadSnapshot | UniversalLeadReadV2Bootstrap,
  owner: SessionScope,
  tokens: ScopedTokenSource,
  started: number,
  monotonic: () => number,
  lifecycle: AdmissionLifecycle,
): LeadReadAdmission {
  const issuedAt = Date.parse(response.authority.observedAt);
  const expiresAt = Date.parse(response.authority.expiresAt);
  let lastClock = started;
  let retired = false;
  let timer: ReturnType<typeof setTimeout> | undefined = undefined;
  let unsubscribe = () => {};
  const listeners = new Set<() => void>();
  const retire = () => {
    if (retired) return;
    retired = true;
    clearTimeout(timer);
    unsubscribe();
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* one observer must not block retirement */
      }
    }
    listeners.clear();
  };
  // This clock uses the original server observation. Starting before the HTTP
  // request makes every network/provider/parse delay consume the allowed window.
  // Device wall-clock changes can never extend this in-memory admission.
  const now = () => {
    let current: number;
    try {
      current = monotonic();
    } catch {
      retire();
      return Number.NaN;
    }
    if (!Number.isFinite(current) || current < lastClock) {
      retire();
      return Number.NaN;
    }
    lastClock = current;
    const value = Math.ceil(issuedAt + current - started);
    if (!Number.isSafeInteger(value) || value < issuedAt) {
      retire();
      return Number.NaN;
    }
    return value;
  };
  const assertCurrent = () => {
    const time = now();
    if (
      retired ||
      !tokens.scope.isCurrent(owner) ||
      !lifecycle.isForeground() ||
      !Number.isFinite(time) ||
      time >= expiresAt
    ) {
      retire();
      throw new AuthClientError('SESSION_CHANGED');
    }
  };
  const authority: WorkspaceAuthority = Object.freeze({
    scope: Object.freeze({ ...response.scope }),
    fingerprint: response.authority.fingerprint,
    issuedAt,
    expiresAt,
    capabilities: Object.freeze([
      Object.freeze({
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: Object.freeze({ kind: 'organization' as const }),
        actions:
          response.version === 2
            ? Object.freeze([
                'record:read',
                'projection:replace',
                'projection:delta',
              ] as const)
            : Object.freeze(['record:read', 'projection:replace'] as const),
      }),
    ]),
  });
  const options: WorkspaceOptions = Object.freeze({
    scope: authority.scope,
    now,
    access: Object.freeze({
      kind: 'verified' as const,
      fingerprint: authority.fingerprint,
      getAuthority: () => {
        try {
          assertCurrent();
          return authority;
        } catch {
          return null;
        }
      },
    }),
  });
  // Serialize copied, strictly decoded rows before any asynchronous storage work.
  const rows = Object.freeze(
    response.snapshot.records.map((row) =>
      Object.freeze({
        id: row.id,
        body: JSON.stringify(row),
        ...(row.branch_id === null
          ? {}
          : { target: Object.freeze({ branchId: row.branch_id }) }),
      }),
    ),
  );
  const next = Object.freeze({ ...response.snapshot.cursor });
  assertCurrent();
  unsubscribe = tokens.scope.subscribe(() => {
    if (!tokens.scope.isCurrent(owner)) retire();
  });
  timer = setTimeout(retire, Math.max(0, expiresAt - now()));
  assertCurrent();
  return Object.freeze({
    options,
    recordCount: rows.length,
    observedAt: response.authority.observedAt,
    expiresAt: response.authority.expiresAt,
    assertCurrent,
    async install(store: ScopedWorkspaceStore) {
      assertCurrent();
      if (store.mode !== 'verified' || !sameScope(store.scope, authority.scope))
        throw new AuthClientError('SESSION_CHANGED');
      const expected = await store.cursor('lead');
      assertCurrent();
      await store.replaceSnapshot(
        {
          scope: authority.scope,
          domain: 'lead',
          authorityFingerprint: authority.fingerprint,
          projection: 'lead-root-v1',
          expected,
          next,
          records: rows,
        },
        assertCurrent,
      );
      assertCurrent();
    },
    subscribeRetirement(listener: () => void) {
      if (retired) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close: retire,
  });
}
