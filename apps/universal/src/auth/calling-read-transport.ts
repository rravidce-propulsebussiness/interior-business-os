import {
  UNIVERSAL_CALLING_RESPONSE_MAX_BYTES,
  universalCallingQuerySchema,
  universalCallingLinesQuerySchema,
  universalCallingLinesResponseSchema,
  type UniversalCallingLinesQuery,
  type UniversalCallingLinesResponse,
  universalCallingResponseSchema,
  type UniversalCallingQuery,
  type UniversalCallingResponse,
} from '@business-os/core/universal-calling-read';
import type { AuthConfiguration } from './config';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import { validIdentity, type SessionScope } from './session-epoch';

export type CallingReadResult =
  | Readonly<{ kind: 'observed'; response: UniversalCallingResponse }>
  | Readonly<{ kind: 'unknown' }>;
export type CallingLinesResult =
  | Readonly<{ kind: 'observed'; response: UniversalCallingLinesResponse }>
  | Readonly<{ kind: 'unknown' }>;
type CallOperation =
  | { action: 'incoming'; requestId: string }
  | { action: 'events'; callId: string; requestId: string };
type LinesOperation = { action: 'lines'; requestId: string };
const unknown = Object.freeze({ kind: 'unknown' as const });
const deadlineMs = 20_000;

/** Transient observations for one account epoch and one explicit connection.
 * This never polls automatically, issues controls, obtains TURN credentials,
 * persists call state, or treats an absent event as evidence a call ended.
 */
export class CallingReadTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly connectionId: string | null,
    private readonly lifecycle: AdmissionLifecycle,
    private readonly fetcher: UniversalFetch = (url, init) => fetch(url, init),
    private readonly now: () => number = () => performance.now(),
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }

  incoming(
    requestId: string,
    signal?: AbortSignal,
  ): Promise<CallingReadResult> {
    return this.read({ action: 'incoming', requestId }, signal);
  }

  events(
    callId: string,
    requestId: string,
    signal?: AbortSignal,
  ): Promise<CallingReadResult> {
    return this.read({ action: 'events', callId, requestId }, signal);
  }

  lines(requestId: string, signal?: AbortSignal): Promise<CallingLinesResult> {
    return this.read({ action: 'lines', requestId }, signal);
  }

  isCurrent() {
    return (
      this.tokens.scope.isCurrent(this.owner) && this.lifecycle.isForeground()
    );
  }

  private read(
    operation: CallOperation,
    signal?: AbortSignal,
  ): Promise<CallingReadResult>;
  private read(
    operation: LinesOperation,
    signal?: AbortSignal,
  ): Promise<CallingLinesResult>;
  private async read(
    operation: CallOperation | LinesOperation,
    signal?: AbortSignal,
  ): Promise<CallingReadResult | CallingLinesResult> {
    if (
      signal?.aborted ||
      !this.origin ||
      !this.isCurrent() ||
      !validIdentity(this.owner.userId) ||
      !validIdentity(this.owner.organizationId) ||
      typeof TextEncoder !== 'function' ||
      typeof TextDecoder !== 'function'
    )
      return unknown;
    if ((operation.action === 'lines') !== (this.connectionId === null))
      return unknown;
    const parsed =
      operation.action === 'lines'
        ? universalCallingLinesQuerySchema.safeParse({
            ...operation,
            organizationId: this.owner.organizationId,
          })
        : universalCallingQuerySchema.safeParse({
            ...operation,
            organizationId: this.owner.organizationId,
            connectionId: this.connectionId,
          });
    if (!parsed.success) return unknown;
    const query: UniversalCallingQuery | UniversalCallingLinesQuery =
      parsed.data;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const unsubscribe = this.tokens.scope.subscribe(() => controller.abort());
    const stopLifecycle = this.lifecycle.subscribe(() => controller.abort());
    const timeout = setTimeout(() => controller.abort(), deadlineMs);
    try {
      if (controller.signal.aborted || !this.isCurrent()) return unknown;
      const started = this.now();
      if (
        !Number.isFinite(started) ||
        controller.signal.aborted ||
        !this.isCurrent()
      )
        return unknown;
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !this.isCurrent() ||
        typeof token !== 'string' ||
        token.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
      )
        return unknown;
      const params = new URLSearchParams(query);
      const url =
        this.origin + '/api/universal/calling/read?' + params.toString();
      const response = await untilAborted(
        this.fetcher(url, {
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
      if (
        controller.signal.aborted ||
        !this.isCurrent() ||
        response.status !== 200 ||
        response.redirected ||
        (response.url && response.url !== url)
      )
        return unknown;
      const raw = await boundedJsonResponse(response, {
        maxBytes:
          query.action === 'lines'
            ? 8192
            : UNIVERSAL_CALLING_RESPONSE_MAX_BYTES,
        signal: controller.signal,
      });
      const value =
        query.action === 'lines'
          ? universalCallingLinesResponseSchema.safeParse(raw)
          : universalCallingResponseSchema.safeParse(raw);
      if (!value.success || controller.signal.aborted || !this.isCurrent())
        return unknown;
      const data = value.data;
      if (
        data.scope.userId !== this.owner.userId ||
        data.scope.organizationId !== this.owner.organizationId ||
        data.requestId !== query.requestId ||
        data.action !== query.action
      )
        return unknown;
      if (data.action !== 'lines' && data.connectionId !== this.connectionId)
        return unknown;
      if (
        query.action === 'events' &&
        (data.action !== 'events' ||
          data.callId !== query.callId ||
          data.events.some((event) => event.id !== query.callId))
      )
        return unknown;
      const elapsed = this.now() - started;
      if (
        controller.signal.aborted ||
        !this.isCurrent() ||
        !Number.isFinite(elapsed) ||
        elapsed < 0 ||
        elapsed >= deadlineMs
      )
        return unknown;
      if (data.action === 'lines') return { kind: 'observed', response: data };
      if (data.action === 'incoming' && data.call) {
        // The server's remaining window is consumed in transit. Subtract the
        // entire request lifetime conservatively; never revive an expired ring.
        const remainingMs = Math.floor(data.call.remainingMs - elapsed);
        return {
          kind: 'observed',
          response: {
            ...data,
            call: remainingMs > 0 ? { ...data.call, remainingMs } : null,
          },
        };
      }
      return { kind: 'observed', response: data };
    } catch {
      return unknown;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      unsubscribe();
      stopLifecycle();
      controller.abort();
    }
  }
}
