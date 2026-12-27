import {
  sameOriginal,
  type Command,
  type Entry,
  type ExactReceipt,
} from '../data/outbox';
import type { CanonicalTransport, DeliveryOutcome } from '../data/sync-worker';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { untilAborted, boundedJsonResponse } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import type { SessionScope } from './session-epoch';

export type RetainedCommandRequest = Readonly<{
  original: Command;
  envelope: string;
  assertAuthority?(): void;
  subscribeAuthority?(listener: () => void): () => void;
}>;
export type RetainedCommandCodec<Prepared extends RetainedCommandRequest> =
  Readonly<{
    prepare(entry: Entry, action: 'commit' | 'receipt'): Prepared;
    readReceipt(raw: unknown, prepared: Prepared): ExactReceipt | null;
    paths: Readonly<{ commit: string; receipt: string }>;
    responseMaxBytes: number;
  }>;
type RetainedOutcome = Exclude<DeliveryOutcome, { kind: 'proven-uncommitted' }>;
type RequestOwner = Readonly<{
  signal: AbortSignal;
  assertCurrent(): void;
  close(): void;
}>;
const unknown: RetainedOutcome = Object.freeze({ kind: 'unknown' });
const deadlineMs = 20_000;

/** Shared HTTP lifecycle only. Existing outbox/SyncWorker owns durable claiming,
 * recovery and retries. A codec supplies one reviewed canonical RPC contract. */
export class RetainedCommandHttpTransport<
  Prepared extends RetainedCommandRequest,
> implements CanonicalTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private readonly attempted = new Set<string>();

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly lifecycle: AdmissionLifecycle,
    private readonly codec: RetainedCommandCodec<Prepared>,
    private readonly request: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }

  async send(entry: Entry): Promise<RetainedOutcome> {
    let owner: RequestOwner | undefined;
    try {
      if (
        entry.state !== 'sending' ||
        entry.attempts !== 1 ||
        entry.receipt !== null
      )
        return unknown;
      this.requireOwner(entry);
      const prepared = this.codec.prepare(entry, 'commit');
      this.requireOwner(prepared.original);
      if (this.attempted.has(prepared.original.id)) return unknown;
      // Claim this process-local attempt before token refresh or any other wait.
      // Cross-process replay protection remains the durable outbox's job.
      this.attempted.add(prepared.original.id);
      owner = this.observe(prepared);
      const receipt = await this.exchange('commit', prepared, owner);
      // Keep both observers alive across exchange's terminal return microtask.
      // An account or foreground transition cannot expose a stale receipt.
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
      this.requireOwner(entry);
      const prepared = this.codec.prepare(entry, 'receipt');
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

  private requireOwner(original: Command) {
    if (!this.origin) throw new AuthClientError('UNAVAILABLE');
    if (
      !this.tokens.scope.isCurrent(this.owner) ||
      original.scope.userId !== this.owner.userId ||
      original.scope.organizationId !== this.owner.organizationId ||
      !this.lifecycle.isForeground()
    )
      throw new AuthClientError('SESSION_CHANGED');
  }

  private observe(prepared: Prepared): RequestOwner {
    this.requireOwner(prepared.original);
    if (
      (typeof prepared.assertAuthority === 'function') !==
      (typeof prepared.subscribeAuthority === 'function')
    )
      throw new AuthClientError('FORBIDDEN');
    prepared.assertAuthority?.();
    const controller = new AbortController();
    let stopScope = () => {};
    let stopLifecycle = () => {};
    let stopAuthority = () => {};
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      controller.abort();
      clearTimeout(timeout);
      for (const stop of [stopScope, stopLifecycle, stopAuthority]) {
        try {
          stop();
        } catch {
          /* Observer cleanup cannot revive or confirm a request. */
        }
      }
    };
    try {
      stopScope = this.tokens.scope.subscribe(() => {
        if (!this.tokens.scope.isCurrent(this.owner)) controller.abort();
      });
      // Any lifecycle transition permanently ends this request, even if the
      // app resumes before the next await settles or its clock was paused.
      stopLifecycle = this.lifecycle.subscribe(() => controller.abort());
      if (prepared.subscribeAuthority) {
        stopAuthority = prepared.subscribeAuthority(() => controller.abort());
        if (typeof stopAuthority !== 'function')
          throw new AuthClientError('SESSION_CHANGED');
      }
      timeout = setTimeout(() => controller.abort(), deadlineMs);
      const assertCurrent = () => {
        this.requireOwner(prepared.original);
        prepared.assertAuthority?.();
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
    const url = new URL(this.codec.paths[path], this.origin!).toString();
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
      throw new AuthClientError('INVALID_RESPONSE');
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
      maxBytes: this.codec.responseMaxBytes,
      signal: owner.signal,
    });
    owner.assertCurrent();
    const receipt = this.codec.readReceipt(raw, prepared);
    if (
      receipt !== null &&
      (!sameOriginal(prepared.original, receipt) || !receipt.receipt.length)
    )
      throw new AuthClientError('INVALID_RESPONSE');
    return receipt;
  }
}
