import type { NativePushToken } from '../platform/device-types';
import type { AuthConfiguration } from './config';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { boundedJsonResponse, untilAborted } from './http-response';
import type { ScopedTokenSource, UniversalFetch } from './scoped-api';
import { validIdentity, type SessionScope } from './session-epoch';

export type AndroidRegistrationAction = 'subscribe' | 'unsubscribe' | 'status';
export type AndroidRegistrationResult =
  | Readonly<{
      kind: 'confirmed';
      requestId: string;
      scope: Readonly<{ userId: string; organizationId: string }>;
      action: AndroidRegistrationAction;
      subscribed: boolean;
    }>
  | Readonly<{ kind: 'unknown' }>;

const unknown = Object.freeze({ kind: 'unknown' as const });
const maximumBytes = 8192;
const timeoutMs = 20_000;

function exact(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

/** Explicit staging registration only. This does not request OS permission,
 * subscribe to token events, start retries or establish call/workspace access.
 * One instance belongs to one auth epoch; late results remain unknown.
 */
export class AndroidNotificationRegistration {
  private readonly owner: SessionScope;
  private readonly origin: string | null;
  private busy = false;

  constructor(
    configuration: AuthConfiguration,
    private readonly tokens: ScopedTokenSource,
    private readonly lifecycle: AdmissionLifecycle,
    private readonly fetcher: UniversalFetch = (url, init) => fetch(url, init),
  ) {
    this.owner = Object.freeze(tokens.scope.capture());
    this.origin = configuration.enabled ? configuration.config.apiOrigin : null;
  }

  async execute(
    action: AndroidRegistrationAction,
    device: NativePushToken,
    requestId: string,
  ): Promise<AndroidRegistrationResult> {
    if (
      !this.origin ||
      this.busy ||
      !this.lifecycle.isForeground() ||
      !this.tokens.scope.isCurrent(this.owner) ||
      !validIdentity(this.owner.userId) ||
      !validIdentity(this.owner.organizationId) ||
      !validIdentity(requestId) ||
      !['subscribe', 'unsubscribe', 'status'].includes(action) ||
      !device ||
      device.platform !== 'android' ||
      device.provider !== 'fcm' ||
      device.registeredWithBackend !== false ||
      typeof device.token !== 'string' ||
      device.token.length < 20 ||
      device.token.length > 4096 ||
      !/^[A-Za-z0-9:_-]+$/.test(device.token) ||
      typeof TextEncoder !== 'function' ||
      typeof TextDecoder !== 'function'
    )
      return unknown;
    const scope = Object.freeze({
      userId: this.owner.userId,
      organizationId: this.owner.organizationId,
    });
    const body = JSON.stringify({
      version: 1,
      requestId,
      scope,
      action,
      device: {
        platform: 'android',
        provider: 'fcm',
        token: device.token,
      },
    });
    if (new TextEncoder().encode(body).byteLength > maximumBytes)
      return unknown;
    this.busy = true;
    const controller = new AbortController();
    const unsubscribe = this.tokens.scope.subscribe(() => controller.abort());
    const stopLifecycle = this.lifecycle.subscribe(() => controller.abort());
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (controller.signal.aborted || !this.lifecycle.isForeground())
        return unknown;
      const bearer = await untilAborted(
        this.tokens.getAccessToken(this.owner),
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !this.lifecycle.isForeground() ||
        !this.tokens.scope.isCurrent(this.owner) ||
        typeof bearer !== 'string' ||
        bearer.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer)
      )
        return unknown;
      const url =
        this.origin + '/api/universal/notifications/android-registration';
      const response = await untilAborted(
        this.fetcher(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearer}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body,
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
        !this.lifecycle.isForeground() ||
        !this.tokens.scope.isCurrent(this.owner) ||
        response.status !== 200 ||
        response.redirected ||
        (response.url && response.url !== url)
      )
        return unknown;
      const value = await boundedJsonResponse(response, {
        maxBytes: maximumBytes,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        !this.lifecycle.isForeground() ||
        !this.tokens.scope.isCurrent(this.owner) ||
        !exact(value, [
          'version',
          'requestId',
          'scope',
          'action',
          'subscribed',
        ]) ||
        !exact(value.scope, ['userId', 'organizationId']) ||
        value.version !== 1 ||
        value.requestId !== requestId ||
        value.action !== action ||
        value.scope.userId !== scope.userId ||
        value.scope.organizationId !== scope.organizationId ||
        typeof value.subscribed !== 'boolean' ||
        (action === 'subscribe' && value.subscribed !== true) ||
        (action === 'unsubscribe' && value.subscribed !== false)
      )
        return unknown;
      return Object.freeze({
        kind: 'confirmed',
        requestId,
        scope,
        action,
        subscribed: value.subscribed,
      });
    } catch {
      // A timeout, provider error or retired session never proves non-registration.
      return unknown;
    } finally {
      clearTimeout(timeout);
      unsubscribe();
      stopLifecycle();
      controller.abort();
      this.busy = false;
    }
  }
}
