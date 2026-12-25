import {
  sameUniversalLeadEditOriginal,
  universalLeadEditOriginalSchema,
  universalLeadEditResponseSchema,
  UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES,
  UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES,
  type UniversalLeadEditOriginal,
} from '@business-os/core/universal-lead-edit';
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
type Prepared = Readonly<{
  original: UniversalLeadEditOriginal;
  envelope: string;
  entry: Entry;
}>;
export type LeadEditRequestAuthority = Readonly<{
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
/** The verified command controller supplies an exact command/recovery handle.
 * Resolve once per request; a later renewal must never rescue that request. */
export type LeadEditRequestAuthorityResolver = (
  entry: Entry,
  action: 'commit' | 'receipt',
) => LeadEditRequestAuthority;
type RequestOwner = Readonly<{
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;
const unknown: Outcome = Object.freeze({ kind: 'unknown' });

function prepare(entry: Entry): Prepared {
  if (typeof TextEncoder !== 'function' || typeof TextDecoder !== 'function')
    throw new AuthClientError('INVALID_RESPONSE');
  // The strict schema copies identity objects and keeps the original body
  // string byte-for-byte. No edit or normalization occurs after a durable claim.
  const parsed = universalLeadEditOriginalSchema.parse({
    scope: entry.scope,
    id: entry.id,
    operation: entry.operation,
    body: entry.body,
  });
  parseUntrustedJson(parsed.body);
  const original = Object.freeze({
    ...parsed,
    scope: Object.freeze({ ...parsed.scope }),
  });
  const envelope = JSON.stringify({ version: 1, original });
  if (
    new TextEncoder().encode(envelope).byteLength >
    UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES
  )
    throw new AuthClientError('INVALID_RESPONSE');
  return {
    original,
    envelope,
    entry: Object.freeze({
      ...original,
      state: entry.state,
      attempts: entry.attempts,
      nextAttemptAt: entry.nextAttemptAt,
      receipt: entry.receipt,
    }),
  };
}

function exactReceipt(raw: unknown, prepared: Prepared): ExactReceipt | null {
  const response = universalLeadEditResponseSchema.parse(raw);
  if (!sameUniversalLeadEditOriginal(prepared.original, response.original))
    throw new AuthClientError('INVALID_RESPONSE');
  if (response.outcome === 'unknown') return null;
  // Stable field order prevents wire key order from changing an acknowledged receipt.
  const receipt = {
    operation: response.receipt.operation,
    submissionId: response.receipt.submissionId,
    leadId: response.receipt.leadId,
    baseVersion: response.receipt.baseVersion,
    committedVersion: response.receipt.committedVersion,
  };
  return Object.freeze({
    ...prepared.original,
    receipt: JSON.stringify(receipt),
  });
}

/** Fixed staging adapter for the existing outbox. It creates no authority,
 * worker or draft access. An absent/unavailable receipt remains unknown. */
export class LeadEditTransport implements CanonicalTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly attempted = new Set<string>();
  private readonly tokens: ScopedTokenSource;
  private readonly lifecycle: AdmissionLifecycle;
  private readonly request: UniversalFetch;
  private readonly resolveAuthority:
    LeadEditRequestAuthorityResolver | undefined;

  constructor(
    configuration: AuthConfiguration,
    tokens: ScopedTokenSource,
    lifecycle: AdmissionLifecycle,
    request: UniversalFetch = (url, init) => fetch(url, init),
    resolveAuthority?: LeadEditRequestAuthorityResolver,
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
    this.tokens = tokens;
    this.lifecycle = lifecycle;
    this.request = request;
    this.resolveAuthority = resolveAuthority;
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
      const prepared = prepare(entry);
      this.requireOwner(prepared.original);
      if (this.attempted.has(prepared.original.id)) return unknown;
      this.attempted.add(prepared.original.id);
      owner = this.observe(prepared, 'commit');
      const receipt = await this.exchange('commit', prepared, owner);
      // Keep retirement observation alive across exchange's return microtask.
      // A background/resume or account change there still leaves uncertainty.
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
      const prepared = prepare(entry);
      owner = this.observe(prepared, 'receipt');
      const receipt = await this.exchange('receipt', prepared, owner);
      owner.assertCurrent();
      return receipt;
    } catch {
      return null;
    } finally {
      owner?.close();
    }
  }
  private requireOwner(original: UniversalLeadEditOriginal) {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      !this.tokens.scope.isCurrent(this.owner) ||
      original.scope.userId !== this.owner.userId ||
      original.scope.organizationId !== this.owner.organizationId ||
      !this.lifecycle.isForeground()
    )
      throw new AuthClientError('SESSION_CHANGED');
  }
  private observe(
    prepared: Prepared,
    action: 'commit' | 'receipt',
  ): RequestOwner {
    const original = prepared.original;
    this.requireOwner(original);
    const controller = new AbortController();
    let stopScope = () => {};
    let stopLifecycle = () => {};
    let stopAuthority = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      controller.abort();
      clearTimeout(timer);
      for (const stop of [stopScope, stopLifecycle, stopAuthority]) {
        try {
          stop();
        } catch {
          /* A failed observer cleanup cannot revive or confirm a request. */
        }
      }
    };
    try {
      let assertAuthority: (() => void) | undefined;
      let subscribeAuthority:
        LeadEditRequestAuthority['subscribeRetirement'] | undefined;
      if (this.resolveAuthority !== undefined) {
        const authority = this.resolveAuthority(prepared.entry, action);
        if (
          typeof authority?.assertCurrent !== 'function' ||
          typeof authority.subscribeRetirement !== 'function'
        )
          throw new AuthClientError('SESSION_CHANGED');
        // Capture methods as well as the handle: replacing a resolver result's
        // properties while token/body work awaits cannot substitute authority.
        assertAuthority = authority.assertCurrent.bind(authority);
        subscribeAuthority = authority.subscribeRetirement.bind(authority);
        assertAuthority();
      }
      stopScope = this.tokens.scope.subscribe(() => {
        if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
      });
      stopLifecycle = this.lifecycle.subscribe(() => controller.abort());
      if (subscribeAuthority) {
        const stop = subscribeAuthority(() => controller.abort());
        if (typeof stop !== 'function')
          throw new AuthClientError('SESSION_CHANGED');
        stopAuthority = stop;
      }
      timer = setTimeout(() => controller.abort(), 20_000);
      const assertCurrent = () => {
        this.requireOwner(original);
        assertAuthority?.();
        if (controller.signal.aborted)
          throw new AuthClientError('NETWORK_UNAVAILABLE');
      };
      assertCurrent();
      return { signal: controller.signal, assertCurrent, close };
    } catch (error) {
      close();
      throw error;
    }
  }
  private async exchange(
    path: 'commit' | 'receipt',
    prepared: Prepared,
    owner: RequestOwner,
  ): Promise<ExactReceipt | null> {
    owner.assertCurrent();
    const url = new URL(
      `/api/universal/leads/edit/${path}`,
      this.origin!,
    ).toString();
    const token = await untilAborted(
      this.tokens.getAccessToken(this.owner),
      owner.signal,
    );
    owner.assertCurrent();
    if (
      typeof token !== 'string' ||
      token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      throw new AuthClientError('AUTHENTICATION_FAILED');
    owner.assertCurrent();
    const response = await untilAborted(
      this.request(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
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
      maxBytes: UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES,
      signal: owner.signal,
    });
    owner.assertCurrent();
    return exactReceipt(raw, prepared);
  }
}
