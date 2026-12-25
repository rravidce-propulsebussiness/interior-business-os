import {
  decodeUniversalLeadSnapshot,
  universalLeadIdentitySchema,
  UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES,
  type UniversalLeadSnapshot,
} from '@business-os/core/universal-lead-snapshot';
import { sameScope } from '../data/outbox';
import type {
  ScopedWorkspaceStore,
  WorkspaceAuthority,
  WorkspaceOptions,
} from '../data/workspace-types';
import type { AuthConfiguration } from './config';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionEpoch, SessionScope } from './session-epoch';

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

type Dependencies = Readonly<{
  requestId: () => string;
  lifecycle: AdmissionLifecycle;
  monotonic?: () => number;
  request?: UniversalFetch;
}>;

type AuthorityOwner = {
  scope: SessionScope;
  lifecycle: AdmissionLifecycle;
  begin(): number;
  assertOwner(): void;
  assertLatest(ticket: number): void;
  accept(ticket: number, next: LeadReadAdmission): void;
  invalidate(): void;
  dispose(): void;
};
// One ephemeral authority owner per authentication epoch, including separate
// transport instances. This is not storage and is never used after a restart.
const authorityOwners = new WeakMap<SessionEpoch, AuthorityOwner>();
function getAuthorityOwner(
  tokens: ScopedTokenSource,
  scope: SessionScope,
  lifecycle: AdmissionLifecycle,
): AuthorityOwner {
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
  const state: AuthorityOwner = {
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

function admission(
  response: UniversalLeadSnapshot,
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
        actions: Object.freeze(['record:read', 'projection:replace'] as const),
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

/** One fixed staging-only read. Directory pages and cached JSON cannot enter
 * this admission path. There is no automatic retry, writer, or lease renewal. */
export class LeadSnapshotTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly monotonic: () => number;
  private readonly request: UniversalFetch;
  private readonly usedIds = new Set<string>();
  private readonly authorityOwner: AuthorityOwner;
  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly dependencies: Dependencies,
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.authorityOwner = getAuthorityOwner(
      tokens,
      this.owner,
      dependencies.lifecycle,
    );
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.monotonic = dependencies.monotonic ?? (() => performance.now());
    this.request = dependencies.request ?? ((url, init) => fetch(url, init));
  }
  private requireOwner() {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      !this.tokens.scope.isCurrent(this.owner) ||
      !universalLeadIdentitySchema.safeParse(this.owner.userId).success ||
      !universalLeadIdentitySchema.safeParse(this.owner.organizationId).success
    )
      throw new AuthClientError('SESSION_CHANGED');
    this.authorityOwner.assertOwner();
  }
  async load(): Promise<LeadReadAdmission> {
    this.requireOwner();
    const ticket = this.authorityOwner.begin();
    const started = this.monotonic();
    const requestId = this.dependencies.requestId();
    if (
      !Number.isFinite(started) ||
      started < 0 ||
      !universalLeadIdentitySchema.safeParse(requestId).success ||
      this.usedIds.has(requestId) ||
      this.usedIds.size >= 1000
    )
      throw new AuthClientError('VALIDATION_FAILED');
    this.usedIds.add(requestId);
    const scope = {
      userId: this.owner.userId!,
      organizationId: this.owner.organizationId!,
    };
    const url = new URL('/api/universal/leads/snapshot', this.origin!);
    url.searchParams.set('organizationId', scope.organizationId);
    url.searchParams.set('requestId', requestId);
    const controller = new AbortController();
    const unsubscribe = this.tokens.scope.subscribe(() => {
      if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
    });
    const stopLifecycle = this.dependencies.lifecycle.subscribe(() =>
      controller.abort(),
    );
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const assertRequestCurrent = () => {
      this.requireOwner();
      this.authorityOwner.assertLatest(ticket);
      if (controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
    };
    try {
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      assertRequestCurrent();
      if (
        typeof token !== 'string' ||
        token.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
      )
        throw new AuthClientError('AUTHENTICATION_FAILED');
      const response = await untilAborted(
        this.request(url.toString(), {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        }),
        controller.signal,
      );
      // A superseded response, including a denial, cannot retire newer proof.
      assertRequestCurrent();
      if (
        response.redirected ||
        (response.url && response.url !== url.toString())
      )
        throw new AuthClientError('INVALID_RESPONSE');
      if (response.status !== 200) {
        if (response.status === 401 || response.status === 403)
          this.authorityOwner.invalidate();
        if (response.status === 401)
          throw new AuthClientError('AUTHENTICATION_FAILED');
        if (response.status === 403) throw new AuthClientError('FORBIDDEN');
        throw new AuthClientError('NETWORK_UNAVAILABLE');
      }
      const raw = await boundedJsonResponse(response, {
        maxBytes: UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES,
        signal: controller.signal,
      });
      let snapshot: UniversalLeadSnapshot;
      try {
        snapshot = decodeUniversalLeadSnapshot(raw, scope, requestId);
      } catch {
        throw new AuthClientError('INVALID_RESPONSE');
      }
      assertRequestCurrent();
      const result = admission(
        snapshot,
        this.owner,
        this.tokens,
        started,
        this.monotonic,
        this.dependencies.lifecycle,
      );
      this.authorityOwner.accept(ticket, result);
      return result;
    } catch (error) {
      if (!this.tokens.scope.isCurrent(this.owner))
        throw new AuthClientError('SESSION_CHANGED');
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
      unsubscribe();
      stopLifecycle();
      controller.abort();
    }
  }
}
