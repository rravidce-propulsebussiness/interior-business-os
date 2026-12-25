import {
  decodeUniversalLeadReadV2Bootstrap,
  decodeUniversalLeadReadV2Delta,
  universalLeadReadV2DeltaRequestSchema,
  UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES,
  UNIVERSAL_LEAD_READ_V2_MAX_BYTES,
  type UniversalLeadReadV2Authority,
  type UniversalLeadReadV2Bootstrap,
  type UniversalLeadReadV2DeltaRequest,
} from '@business-os/core/universal-lead-read-v2';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import {
  createFeedSynchronizer,
  type FeedResponse,
  type FeedSyncResult,
} from '../data/feed-sync';
import { sameScope } from '../data/outbox';
import type { Cursor, VerifiedDelta } from '../data/record-store';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import {
  createLeadReadAdmission,
  getLeadAuthorityOwner,
  type LeadAuthorityOwner,
  type LeadReadAdmission,
} from './lead-read-admission';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionScope } from './session-epoch';

type Dependencies = Readonly<{
  requestId(): string;
  lifecycle: AdmissionLifecycle;
  monotonic?: () => number;
  request?: UniversalFetch;
}>;
export type LeadReadV2SyncPolicy = Readonly<{
  enabled(): boolean;
  online(): boolean;
  limit?: number;
}>;
export type LeadReadV2Synchronizer = Readonly<{
  refresh(options?: { ignoreBackoff?: boolean }): Promise<FeedSyncResult>;
  nextAllowedAt(): number;
  close(): void;
}>;
export type LeadReadV2Admission = LeadReadAdmission &
  Readonly<{
    /** Requires this live admission's successfully installed exact store. It
     * creates no coordinator and grants no additional capability. */
    assertInstalled(store: ScopedWorkspaceStore): void;
    /** Uses the existing workspace/feed engine after this bootstrap is installed.
     * It schedules no polling, enables no settings writes and issues no new lease. */
    createSynchronizer(
      store: ScopedWorkspaceStore,
      policy: LeadReadV2SyncPolicy,
    ): LeadReadV2Synchronizer;
  }>;
type ReadRequest = Readonly<{
  ticket: number;
  started: number;
  requestId: string;
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(object)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(object[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
function authorityIdentity(authority: UniversalLeadReadV2Authority) {
  const context = authority.context;
  return canonical({
    issuer: authority.issuer,
    scope: authority.scope,
    fingerprint: authority.fingerprint,
    epochs: authority.epochs,
    capabilities: authority.capabilities,
    nextEntitlementTransitionAt: authority.nextEntitlementTransitionAt,
    context: {
      ...context,
      roles: context.roles.map(canonical).sort(),
      grants: context.grants.map(canonical).sort(),
      entitlements: [...context.entitlements].sort(),
      industryKeys: [...context.industryKeys].sort(),
    },
  });
}

/** A fixed, foreground staging read lane. V1 and V2 share one authority owner.
 * Only a fresh complete V2 bootstrap admits delta cache writes; no saved JSON,
 * delta response or receipt can reopen or extend that admission. */
export class LeadReadV2Transport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly monotonic: () => number;
  private readonly request: UniversalFetch;
  private readonly authorityOwner: LeadAuthorityOwner;
  private readonly usedIds = new Set<string>();

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly dependencies: Dependencies,
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.monotonic = dependencies.monotonic ?? (() => performance.now());
    this.request = dependencies.request ?? ((url, init) => fetch(url, init));
    this.authorityOwner = getLeadAuthorityOwner(
      tokens,
      this.owner,
      dependencies.lifecycle,
    );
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
  private begin(admission?: LeadReadAdmission): ReadRequest {
    this.requireOwner();
    if (admission) this.authorityOwner.assertAdmission(admission);
    const ticket = this.authorityOwner.begin();
    // Delta reads retain the bootstrap clock. Never create a new time base.
    const started = admission ? 0 : this.monotonic();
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
    const controller = new AbortController();
    const stopScope = this.tokens.scope.subscribe(() => {
      if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
    });
    const stopLifecycle = this.dependencies.lifecycle.subscribe(() =>
      controller.abort(),
    );
    const stopAdmission = admission?.subscribeRetirement(() =>
      controller.abort(),
    );
    const timer = setTimeout(() => controller.abort(), 20_000);
    return {
      ticket,
      started,
      requestId,
      signal: controller.signal,
      assertCurrent: () => {
        this.requireOwner();
        this.authorityOwner.assertLatest(ticket);
        if (admission) this.authorityOwner.assertAdmission(admission);
        if (controller.signal.aborted)
          throw new AuthClientError('NETWORK_UNAVAILABLE');
      },
      close: () => {
        clearTimeout(timer);
        stopScope();
        stopLifecycle();
        stopAdmission?.();
        controller.abort();
      },
    };
  }
  private retire(request: ReadRequest, admission?: LeadReadAdmission) {
    request.assertCurrent();
    if (admission) this.authorityOwner.assertAdmission(admission);
    this.authorityOwner.invalidate();
  }
  private async exchange(
    path: 'snapshot' | 'delta',
    query: Record<string, string>,
    request: ReadRequest,
    admission?: LeadReadAdmission,
  ): Promise<unknown> {
    try {
      request.assertCurrent();
      const url = new URL('/api/universal/leads/v2/' + path, this.origin!);
      for (const [key, value] of Object.entries(query))
        url.searchParams.set(key, value);
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        request.signal,
      );
      request.assertCurrent();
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
          signal: request.signal,
        }),
        request.signal,
      );
      // Sequence-check even denials: an older response cannot retire newer proof.
      request.assertCurrent();
      if (
        response.redirected ||
        (response.url && response.url !== url.toString())
      )
        throw new AuthClientError('INVALID_RESPONSE');
      if (response.status !== 200) {
        if ([401, 403, 409].includes(response.status))
          this.retire(request, admission);
        if (response.status === 401)
          throw new AuthClientError('AUTHENTICATION_FAILED');
        if (response.status === 403) throw new AuthClientError('FORBIDDEN');
        if (response.status === 409)
          throw new AuthClientError('SESSION_CHANGED');
        if (response.status === 413) throw new AuthClientError('UNAVAILABLE');
        throw new AuthClientError('NETWORK_UNAVAILABLE');
      }
      const raw = await boundedJsonResponse(response, {
        maxBytes: UNIVERSAL_LEAD_READ_V2_MAX_BYTES,
        signal: request.signal,
      });
      request.assertCurrent();
      return raw;
    } catch (error) {
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    }
  }
  async load(): Promise<LeadReadV2Admission> {
    let request: ReadRequest | undefined;
    try {
      request = this.begin();
      const scope = {
        userId: this.owner.userId!,
        organizationId: this.owner.organizationId!,
      };
      const raw = await this.exchange(
        'snapshot',
        { organizationId: scope.organizationId, requestId: request.requestId },
        request,
      );
      request.assertCurrent();
      let snapshot: UniversalLeadReadV2Bootstrap;
      try {
        snapshot = decodeUniversalLeadReadV2Bootstrap(raw, {
          version: 2,
          scope,
          requestId: request.requestId,
        });
      } catch {
        throw new AuthClientError('INVALID_RESPONSE');
      }
      request.assertCurrent();
      const base = createLeadReadAdmission(
        snapshot,
        this.owner,
        this.tokens,
        request.started,
        this.monotonic,
        this.dependencies.lifecycle,
      );
      const installed = new WeakSet<ScopedWorkspaceStore>();
      const synchronizers = new WeakMap<
        ScopedWorkspaceStore,
        LeadReadV2Synchronizer
      >();
      const admission: LeadReadV2Admission = Object.freeze({
        ...base,
        assertInstalled: (store: ScopedWorkspaceStore) => {
          this.authorityOwner.assertAdmission(admission);
          if (
            !installed.has(store) ||
            !store.isActive() ||
            store.mode !== 'verified' ||
            !sameScope(store.scope, scope) ||
            !store.can('projection:delta', 'leads') ||
            !store.can('record:read', 'leads')
          )
            throw new AuthClientError('FORBIDDEN');
          this.authorityOwner.assertAdmission(admission);
        },
        install: async (store: ScopedWorkspaceStore) => {
          this.authorityOwner.assertAdmission(admission);
          await base.install(store);
          this.authorityOwner.assertAdmission(admission);
          installed.add(store);
        },
        createSynchronizer: (
          store: ScopedWorkspaceStore,
          policy: LeadReadV2SyncPolicy,
        ) => {
          admission.assertInstalled(store);
          if (
            typeof policy.enabled !== 'function' ||
            typeof policy.online !== 'function'
          )
            throw new AuthClientError('VALIDATION_FAILED');
          const limit = policy.limit ?? 100;
          if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > UNIVERSAL_LEAD_READ_V2_DELTA_MAX_CHANGES
          )
            throw new AuthClientError('VALIDATION_FAILED');
          const previous = synchronizers.get(store);
          if (previous) return previous;
          const next = this.synchronizer(
            admission,
            snapshot,
            store,
            policy,
            limit,
          );
          synchronizers.set(store, next);
          return next;
        },
      });
      this.authorityOwner.accept(request.ticket, admission);
      request.assertCurrent();
      admission.assertCurrent();
      return admission;
    } catch (error) {
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError('NETWORK_UNAVAILABLE');
    } finally {
      request?.close();
    }
  }

  private synchronizer(
    admission: LeadReadV2Admission,
    bootstrap: UniversalLeadReadV2Bootstrap,
    store: ScopedWorkspaceStore,
    policy: LeadReadV2SyncPolicy,
    limit: number,
  ): LeadReadV2Synchronizer {
    let refreshing = false;
    let retired = false;
    let cleanup: Promise<void> | null = null;
    let fence: (() => void) | null = null;
    const retireStore = () => {
      retired = true;
      cleanup ??= store.revoke();
      // Retirement is synchronous. A cleanup failure cannot restore authority.
      void cleanup.catch(() => undefined);
    };
    admission.subscribeRetirement(retireStore);
    const active = () => {
      try {
        if (retired || !store.isActive()) return false;
        this.authorityOwner.assertAdmission(admission);
        fence?.();
        return true;
      } catch {
        return false;
      }
    };
    const coordinator = createFeedSynchronizer(
      store,
      {
        fetch: async (domain, cursor, forceSnapshot) => {
          if (domain !== 'lead') return { kind: 'error', retryable: false };
          return this.delta(
            admission,
            bootstrap,
            cursor,
            forceSnapshot,
            limit,
            (guard) => {
              fence = guard;
            },
          );
        },
      },
      {
        active,
        enabled: () => policy.enabled(),
        online: () => policy.online(),
        mayRead: (domain) =>
          domain === 'lead' && store.can('projection:delta', 'leads'),
        now: () => admission.options.now!(),
        retire: () => admission.close(),
      },
    );
    return Object.freeze({
      refresh: async (options?: {
        ignoreBackoff?: boolean;
      }): Promise<FeedSyncResult> => {
        if (refreshing) return 'busy';
        refreshing = true;
        fence = null;
        try {
          const result = await coordinator.refresh('lead', {
            ignoreBackoff: options?.ignoreBackoff,
          });
          if (retired) {
            try {
              await cleanup;
              return 'revoked';
            } catch {
              return 'error';
            }
          }
          if (!active()) return 'blocked';
          return result;
        } finally {
          fence = null;
          refreshing = false;
        }
      },
      nextAllowedAt: () => coordinator.nextAllowedAt('lead'),
      close: () => admission.close(),
    });
  }
  private async delta(
    admission: LeadReadV2Admission,
    bootstrap: UniversalLeadReadV2Bootstrap,
    cursor: Cursor | null,
    forceSnapshot: boolean,
    limit: number,
    fence: (guard: () => void) => void,
  ): Promise<FeedResponse> {
    let request: ReadRequest | undefined;
    try {
      request = this.begin(admission);
      const ticket = request.ticket;
      fence(() => {
        this.authorityOwner.assertLatest(ticket);
        this.authorityOwner.assertAdmission(admission);
      });
      if (forceSnapshot || cursor === null) {
        // A reset/CAS fallback needs an explicit fresh bootstrap and storage
        // activation. Never install a cached snapshot under the old grant.
        this.retire(request, admission);
        return { kind: 'revoked' };
      }
      const input: UniversalLeadReadV2DeltaRequest =
        universalLeadReadV2DeltaRequestSchema.parse({
          version: 2,
          scope: bootstrap.scope,
          requestId: request.requestId,
          expected: {
            cursor: { ...cursor },
            authorityFingerprint: bootstrap.authority.fingerprint,
            epochs: { ...bootstrap.authority.epochs },
          },
          limit,
        });
      const raw = await this.exchange(
        'delta',
        {
          organizationId: input.scope.organizationId,
          requestId: input.requestId,
          generation: input.expected.cursor.generation,
          afterRevision: input.expected.cursor.revision,
          authorityFingerprint: input.expected.authorityFingerprint,
          authorizationEpoch: input.expected.epochs.authorization,
          stagingEpoch: input.expected.epochs.staging,
          limit: String(input.limit),
        },
        request,
        admission,
      );
      request.assertCurrent();
      const response = decodeUniversalLeadReadV2Delta(raw, input);
      request.assertCurrent();
      if (
        response.delta.kind === 'reset-required' ||
        authorityIdentity(response.authority) !==
          authorityIdentity(bootstrap.authority) ||
        Date.parse(response.authority.observedAt) <
          Date.parse(bootstrap.authority.observedAt) ||
        Date.parse(response.authority.observedAt) >=
          Date.parse(bootstrap.authority.expiresAt) ||
        Date.parse(response.authority.expiresAt) <
          Date.parse(bootstrap.authority.expiresAt)
      ) {
        this.retire(request, admission);
        return { kind: 'revoked' };
      }
      // Fresh authority dates validate this response only. The bootstrap's
      // issuedAt/expiresAt and its monotonic clock remain immutable.
      if (response.delta.changeCount === 0) return { kind: 'unchanged' };
      const page = response.delta;
      const batch: VerifiedDelta = Object.freeze({
        scope: Object.freeze({ ...input.scope }),
        domain: 'lead',
        authorityFingerprint: input.expected.authorityFingerprint,
        projection: 'lead-root-v1',
        expected: Object.freeze({ ...input.expected.cursor }),
        next: Object.freeze({ ...page.cursor }),
        upsertIds: Object.freeze(
          page.changes
            .filter((change) => change.action === 'upsert')
            .map((change) => change.recordId),
        ),
        deleteIds: Object.freeze(
          page.changes
            .filter((change) => change.action === 'delete')
            .map((change) => change.recordId),
        ),
        records: Object.freeze(
          page.records.map((row) =>
            Object.freeze({
              id: row.id,
              body: JSON.stringify(row),
              ...(row.branch_id === null
                ? {}
                : { target: Object.freeze({ branchId: row.branch_id }) }),
            }),
          ),
        ),
      });
      request.assertCurrent();
      return { kind: 'delta', delta: batch };
    } catch (error) {
      return {
        kind: 'error',
        retryable:
          error instanceof AuthClientError &&
          error.code === 'NETWORK_UNAVAILABLE',
      };
    } finally {
      request?.close();
    }
  }
}
