import {
  universalLeadCreateRequestSchema,
  universalLeadCreateResponseSchema,
  sameUniversalLeadCreateOriginal,
  canonicalLeadCreateValue,
  UNIVERSAL_LEAD_CREATE_REQUEST_MAX_BYTES,
  UNIVERSAL_LEAD_CREATE_RESPONSE_MAX_BYTES,
  type UniversalLeadCreateRequest,
} from '@business-os/core/universal-lead-create';
import type { Entry, ExactReceipt } from '../data/outbox';
import type { CanonicalTransport, DeliveryOutcome } from '../data/sync-worker';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import {
  boundedJsonResponse,
  parseUntrustedJson,
  untilAborted,
} from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionScope } from './session-epoch';

type Outcome = Exclude<DeliveryOutcome, { kind: 'proven-uncommitted' }>;
export type LeadCreateRequestAuthority = Readonly<{
  origin: UniversalLeadCreateRequest['origin'];
  expected: UniversalLeadCreateRequest['expected'];
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
/** Supplied only by the shared command controller after its exact retained
 * original passes current policy. The outer correlation grants no authority. */
export type LeadCreateRequestAuthorityResolver = (
  entry: Entry,
  action: 'commit' | 'receipt',
) => LeadCreateRequestAuthority;
type Prepared = Readonly<{
  wire: UniversalLeadCreateRequest;
  envelope: string;
  assertAuthority(): void;
  subscribeAuthority(listener: () => void): () => void;
}>;
type RequestOwner = Readonly<{
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;
const unknown: Outcome = Object.freeze({ kind: 'unknown' });

/** Fixed create/receipt staging gateway for the same command queue/worker. It cannot
 * dispatch without an exact runtime command grant, never replays an uncertain
 * original, and keeps the original body string unchanged. */
export class LeadCreateTransport implements CanonicalTransport {
  private readonly scope: SessionScope;
  private readonly origin: string | null;
  private readonly attempted = new Set<string>();

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly lifecycle: AdmissionLifecycle,
    private readonly resolveAuthority: LeadCreateRequestAuthorityResolver,
    private readonly request: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    this.scope = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }
  private prepare(entry: Entry, action: 'commit' | 'receipt'): Prepared {
    const snapshot: Entry = Object.freeze({
      scope: Object.freeze({ ...entry.scope }),
      id: entry.id,
      operation: entry.operation,
      body: entry.body,
      state: entry.state,
      attempts: entry.attempts,
      nextAttemptAt: entry.nextAttemptAt,
      receipt: entry.receipt,
    });
    this.requireOwner(snapshot);
    if (typeof this.resolveAuthority !== 'function')
      throw new AuthClientError('FORBIDDEN');
    const authority = this.resolveAuthority(snapshot, action);
    if (
      typeof authority?.assertCurrent !== 'function' ||
      typeof authority.subscribeRetirement !== 'function'
    )
      throw new AuthClientError('FORBIDDEN');
    const assertAuthority = authority.assertCurrent.bind(authority);
    const subscribeAuthority = authority.subscribeRetirement.bind(authority);
    assertAuthority();
    parseUntrustedJson(snapshot.body);
    const parsed = universalLeadCreateRequestSchema.parse({
      version: 1,
      original: {
        scope: snapshot.scope,
        id: snapshot.id,
        operation: snapshot.operation,
        body: snapshot.body,
      },
      origin: authority.origin,
      expected: authority.expected,
    });
    if (
      parsed.expected.purpose !==
      (action === 'commit' ? 'command' : 'receipt-recovery')
    )
      throw new AuthClientError('FORBIDDEN');
    if (action === 'commit') {
      const proofKeys = [
        'readFingerprint',
        'authorityFingerprint',
        'authorizationEpoch',
        'catalogEpoch',
        'enrollmentGeneration',
      ] as const;
      if (proofKeys.some((key) => parsed.origin[key] !== parsed.expected[key]))
        throw new AuthClientError('FORBIDDEN');
    }
    const wire: UniversalLeadCreateRequest = Object.freeze({
      ...parsed,
      original: Object.freeze({
        ...parsed.original,
        scope: Object.freeze({ ...parsed.original.scope }),
      }),
      origin: Object.freeze({ ...parsed.origin }),
      expected: Object.freeze({ ...parsed.expected }),
    });
    const envelope = JSON.stringify(wire);
    if (
      new TextEncoder().encode(envelope).byteLength >
      UNIVERSAL_LEAD_CREATE_REQUEST_MAX_BYTES
    )
      throw new AuthClientError('VALIDATION_FAILED');
    assertAuthority();
    this.requireOwner(wire.original);
    return { wire, envelope, assertAuthority, subscribeAuthority };
  }
  private requireOwner(
    original: UniversalLeadCreateRequest['original'] | Entry,
  ) {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      !this.tokens.scope.isCurrent(this.scope) ||
      original.scope.userId !== this.scope.userId ||
      original.scope.organizationId !== this.scope.organizationId ||
      !this.lifecycle.isForeground()
    )
      throw new AuthClientError('SESSION_CHANGED');
  }
  private observe(prepared: Prepared): RequestOwner {
    const controller = new AbortController();
    const stops: (() => void)[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      controller.abort();
      clearTimeout(timer);
      for (const stop of stops.splice(0)) {
        try {
          stop();
        } catch {
          /* Cleanup cannot revive a request. */
        }
      }
    };
    const assertCurrent = () => {
      this.requireOwner(prepared.wire.original);
      prepared.assertAuthority();
      if (closed || controller.signal.aborted)
        throw new AuthClientError('NETWORK_UNAVAILABLE');
    };
    const watch = (subscribe: (listener: () => void) => () => void) => {
      const stop = subscribe(() => controller.abort());
      if (typeof stop !== 'function')
        throw new AuthClientError('SESSION_CHANGED');
      stops.push(stop);
    };
    try {
      assertCurrent();
      watch((retire) =>
        this.tokens.scope.subscribe(() => {
          if (!this.tokens.scope.isCurrent(this.scope)) retire();
        }),
      );
      watch((retire) => this.lifecycle.subscribe(retire));
      watch(prepared.subscribeAuthority);
      timer = setTimeout(() => controller.abort(), 20_000);
      assertCurrent();
      return { signal: controller.signal, assertCurrent, close };
    } catch (error) {
      close();
      throw error;
    }
  }
  private async exchange(
    action: 'commit' | 'receipt',
    prepared: Prepared,
    owner: RequestOwner,
  ): Promise<ExactReceipt | null> {
    owner.assertCurrent();
    const url = new URL(
      '/api/universal/leads/create/' + action,
      this.origin!,
    ).toString();
    const token = await untilAborted(
      this.tokens.getAccessToken(this.scope),
      owner.signal,
    );
    owner.assertCurrent();
    if (
      typeof token !== 'string' ||
      token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      throw new AuthClientError('AUTHENTICATION_FAILED');
    const response = await untilAborted(
      this.request(url, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: prepared.envelope,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: owner.signal,
      }),
      owner.signal,
    );
    owner.assertCurrent();
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== url)
    )
      throw new AuthClientError('INVALID_RESPONSE');
    const raw = await boundedJsonResponse(response, {
      maxBytes: UNIVERSAL_LEAD_CREATE_RESPONSE_MAX_BYTES,
      signal: owner.signal,
    });
    owner.assertCurrent();
    const value = universalLeadCreateResponseSchema.parse(raw);
    if (
      !sameUniversalLeadCreateOriginal(
        value.original,
        prepared.wire.original,
      ) ||
      canonicalLeadCreateValue(value.origin) !==
        canonicalLeadCreateValue(prepared.wire.origin)
    )
      throw new AuthClientError('INVALID_RESPONSE');
    if (value.outcome === 'unknown') return null;
    const receipt = Object.freeze({
      operation: value.receipt.operation,
      submissionId: value.receipt.submissionId,
      draftId: value.receipt.draftId,
      leadId: value.receipt.leadId,
      leadNumber: value.receipt.leadNumber,
      committedVersion: value.receipt.committedVersion,
    });
    owner.assertCurrent();
    return Object.freeze({
      ...prepared.wire.original,
      receipt: JSON.stringify(receipt),
    });
  }
  async send(entry: Entry): Promise<Outcome> {
    let owner: RequestOwner | undefined;
    try {
      if (
        entry.state !== 'sending' ||
        entry.attempts !== 1 ||
        entry.receipt !== null
      )
        return unknown;
      const prepared = this.prepare(entry, 'commit');
      if (this.attempted.has(prepared.wire.original.id)) return unknown;
      this.attempted.add(prepared.wire.original.id);
      owner = this.observe(prepared);
      const receipt = await this.exchange('commit', prepared, owner);
      owner.assertCurrent();
      return receipt ? { kind: 'confirmed', receipt } : unknown;
    } catch {
      return unknown;
    } finally {
      owner?.close();
    }
  }
  async lookup(entry: Entry): Promise<ExactReceipt | null> {
    let owner: RequestOwner | undefined;
    try {
      if (
        !['sending', 'unknown'].includes(entry.state) ||
        !Number.isSafeInteger(entry.attempts) ||
        entry.attempts < 1 ||
        entry.receipt !== null
      )
        return null;
      const prepared = this.prepare(entry, 'receipt');
      owner = this.observe(prepared);
      const receipt = await this.exchange('receipt', prepared, owner);
      owner.assertCurrent();
      return receipt;
    } catch {
      return null;
    } finally {
      owner?.close();
    }
  }
}
