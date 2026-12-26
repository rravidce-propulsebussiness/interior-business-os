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
import type { SessionScope } from './session-epoch';

// Existing lead APIs retain their structural contract while all reviewed read
// transports share one ephemeral owner for the authentication epoch.
export type {
  WorkspaceReadAdmission as LeadReadAdmission,
  WorkspaceAuthorityOwner as LeadAuthorityOwner,
} from './workspace-read-owner';
export { getWorkspaceAuthorityOwner as getLeadAuthorityOwner } from './workspace-read-owner';
import type { WorkspaceReadAdmission as LeadReadAdmission } from './workspace-read-owner';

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
