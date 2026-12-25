import {
  decodeUniversalLeadSnapshot,
  universalLeadIdentitySchema,
  UNIVERSAL_LEAD_SNAPSHOT_MAX_BYTES,
  type UniversalLeadSnapshot,
} from '@business-os/core/universal-lead-snapshot';
import type { AuthConfiguration } from './config';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { AuthClientError } from './errors';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionScope } from './session-epoch';
import {
  createLeadReadAdmission,
  getLeadAuthorityOwner,
  type LeadAuthorityOwner,
  type LeadReadAdmission,
} from './lead-read-admission';
export type { LeadReadAdmission } from './lead-read-admission';

type Dependencies = Readonly<{
  requestId: () => string;
  lifecycle: AdmissionLifecycle;
  monotonic?: () => number;
  request?: UniversalFetch;
}>;

/** One fixed staging-only read. Directory pages and cached JSON cannot enter
 * this admission path. There is no automatic retry, writer, or lease renewal. */
export class LeadSnapshotTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly monotonic: () => number;
  private readonly request: UniversalFetch;
  private readonly usedIds = new Set<string>();
  private readonly authorityOwner: LeadAuthorityOwner;
  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly dependencies: Dependencies,
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.authorityOwner = getLeadAuthorityOwner(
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
      const result = createLeadReadAdmission(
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
