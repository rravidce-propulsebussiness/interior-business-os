import {
  WHATSAPP_READ_MAX_BYTES,
  whatsappReadQuerySchema,
  whatsappReadResponseSchema,
  type WhatsAppReadResponse,
} from '@business-os/core/universal-whatsapp-read';
import type { AuthConfiguration } from './config';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import { validIdentity, type SessionScope } from './session-epoch';

export type WhatsAppReadOperation =
  | { action: 'inbox'; page: number; requestId: string }
  | { action: 'thread'; contactId: string; waId: string; requestId: string };
export type WhatsAppReadResult =
  | Readonly<{ kind: 'observed'; response: WhatsAppReadResponse }>
  | Readonly<{ kind: 'unknown' }>;
const unknown = Object.freeze({ kind: 'unknown' as const });

/** Explicit, transient observations for one reviewed line and account epoch. */
export class WhatsAppReadTransport {
  private readonly owner: SessionScope;
  private readonly origin: string | null;

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly connectionId: string,
    private readonly lifecycle: AdmissionLifecycle,
    private readonly fetcher: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin =
      configuration.enabled && configuration.config.environment === 'staging'
        ? configuration.config.apiOrigin
        : null;
  }

  private current() {
    return (
      this.tokens.scope.isCurrent(this.owner) && this.lifecycle.isForeground()
    );
  }

  async read(
    operation: WhatsAppReadOperation,
    signal?: AbortSignal,
  ): Promise<WhatsAppReadResult> {
    if (
      signal?.aborted ||
      !this.origin ||
      !this.current() ||
      !validIdentity(this.owner.userId) ||
      !validIdentity(this.owner.organizationId)
    )
      return unknown;
    const parsed = whatsappReadQuerySchema.safeParse({
      ...operation,
      ...(operation.action === 'inbox' ? { page: String(operation.page) } : {}),
      organizationId: this.owner.organizationId,
      connectionId: this.connectionId,
    });
    if (!parsed.success) return unknown;
    const query = parsed.data;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const stopScope = this.tokens.scope.subscribe(cancel);
    const stopLifecycle = this.lifecycle.subscribe(cancel);
    const timeout = setTimeout(cancel, 20_000);
    const current = () => !controller.signal.aborted && this.current();
    try {
      if (!current()) return unknown;
      const token = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      if (
        !current() ||
        typeof token !== 'string' ||
        token.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
      )
        return unknown;
      const url =
        this.origin +
        '/api/universal/whatsapp/read?' +
        new URLSearchParams(query).toString();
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
        !current() ||
        response.status !== 200 ||
        response.redirected ||
        (response.url && response.url !== url)
      )
        return unknown;
      const parsedResponse = whatsappReadResponseSchema.safeParse(
        await boundedJsonResponse(response, {
          maxBytes: WHATSAPP_READ_MAX_BYTES,
          signal: controller.signal,
        }),
      );
      if (!current() || !parsedResponse.success) return unknown;
      const data = parsedResponse.data;
      if (
        data.scope.userId !== this.owner.userId ||
        data.scope.organizationId !== this.owner.organizationId ||
        data.connectionId !== this.connectionId ||
        data.requestId !== query.requestId ||
        data.action !== query.action
      )
        return unknown;
      if (
        query.action === 'inbox' &&
        (data.action !== 'inbox' || data.page !== Number(query.page))
      )
        return unknown;
      if (
        query.action === 'thread' &&
        (data.action !== 'thread' ||
          data.contact.id !== query.contactId ||
          data.contact.wa_id !== query.waId)
      )
        return unknown;
      return { kind: 'observed', response: data };
    } catch {
      return unknown;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      stopScope();
      stopLifecycle();
      controller.abort();
    }
  }
}
