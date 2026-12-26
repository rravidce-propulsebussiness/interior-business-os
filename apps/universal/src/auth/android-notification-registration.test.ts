import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AndroidNotificationRegistration,
  type AndroidRegistrationAction,
} from './android-notification-registration';
import type { AuthConfiguration } from './config';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';
import type { NativePushToken } from '../platform/device-types';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const device: NativePushToken = {
  platform: 'android',
  provider: 'fcm',
  token: 'fake_fcm_device_token_fixture',
  registeredWithBackend: false,
};
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.invalid',
    supabaseUrl: 'https://testproject.supabase.co',
    publishableKey: 'sb_publishable_fixture',
    projectRef: 'testproject',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
function reply(
  action: AndroidRegistrationAction = 'subscribe',
  subscribed = action !== 'unsubscribe',
) {
  return {
    version: 1,
    requestId,
    scope: { userId, organizationId },
    action,
    subscribed,
  };
}
function fixture(config = configuration) {
  const scope = new SessionEpoch();
  scope.set(userId, organizationId);
  const getAccessToken = vi.fn(async () => 'unsigned.fixture.signature');
  const fetcher = vi.fn<UniversalFetch>(async () => Response.json(reply()));
  let foreground = true;
  const listeners = new Set<() => void>();
  const lifecycle = {
    isForeground: () => foreground,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const lifecycleEvent = (active: boolean) => {
    foreground = active;
    for (const listener of [...listeners]) listener();
  };
  const transport = new AndroidNotificationRegistration(
    config,
    { scope, getAccessToken },
    lifecycle,
    fetcher,
  );
  return {
    scope,
    getAccessToken,
    fetcher,
    transport,
    lifecycleEvent,
    listeners,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('explicit scoped Android notification registration', () => {
  it.each(['subscribe', 'status', 'unsubscribe'] as const)(
    'sends %s with bearer only and validates the exact response correlation',
    async (action) => {
      const f = fixture();
      f.fetcher.mockResolvedValue(Response.json(reply(action)));
      expect(f.fetcher).not.toHaveBeenCalled();
      const result = await f.transport.execute(action, device, requestId);
      expect(result).toEqual({
        kind: 'confirmed',
        requestId,
        scope: { userId, organizationId },
        action,
        subscribed: action !== 'unsubscribe',
      });
    },
  );
  it('uses the fixed route and omits cookies, redirects and token echo', async () => {
    const f = fixture();
    const result = await f.transport.execute('subscribe', device, requestId);
    expect(result).toEqual({
      kind: 'confirmed',
      requestId,
      scope: { userId, organizationId },
      action: 'subscribe',
      subscribed: true,
    });
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(url).toBe(
      'https://staging.example.invalid/api/universal/notifications/android-registration',
    );
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(init.headers).toEqual({
      Authorization: 'Bearer unsigned.fixture.signature',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      version: 1,
      requestId,
      scope: { userId, organizationId },
      action: 'subscribe',
      device: { platform: 'android', provider: 'fcm', token: device.token },
    });
    expect(JSON.stringify(result)).not.toContain(device.token);
  });
  it('does no token or network work when configuration or identity is unavailable', async () => {
    const disabled = fixture({ enabled: false, reason: 'missing' });
    expect(
      await disabled.transport.execute('subscribe', device, requestId),
    ).toEqual({ kind: 'unknown' });
    expect(disabled.getAccessToken).not.toHaveBeenCalled();
    expect(disabled.fetcher).not.toHaveBeenCalled();
    const f = fixture();
    f.scope.clear();
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
    expect(f.getAccessToken).not.toHaveBeenCalled();
  });
  it.each([
    { ...device, provider: 'apns', platform: 'ios' },
    { ...device, token: '' },
    { ...device, token: 'x'.repeat(4097) },
    { ...device, token: 'invalid whitespace token' },
    { ...device, registeredWithBackend: true },
  ])(
    'rejects unsupported or malformed device evidence %# before auth',
    async (value) => {
      const f = fixture();
      expect(
        await f.transport.execute(
          'subscribe',
          value as NativePushToken,
          requestId,
        ),
      ).toEqual({ kind: 'unknown' });
      expect(f.getAccessToken).not.toHaveBeenCalled();
      expect(f.fetcher).not.toHaveBeenCalled();
    },
  );
  it('rejects invalid request IDs and missing codecs before auth', async () => {
    const f = fixture();
    expect(await f.transport.execute('subscribe', device, 'invalid')).toEqual({
      kind: 'unknown',
    });
    vi.stubGlobal('TextEncoder', undefined);
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
    expect(f.getAccessToken).not.toHaveBeenCalled();
  });
  it.each([401, 403, 409, 413, 500, 503])(
    'leaves HTTP %i unknown with no retry or inferred removal',
    async (status) => {
      const f = fixture();
      f.fetcher.mockResolvedValue(
        Response.json({ error: 'fixture private details' }, { status }),
      );
      expect(await f.transport.execute('subscribe', device, requestId)).toEqual(
        { kind: 'unknown' },
      );
      expect(f.fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    { ...reply(), version: 2 },
    { ...reply(), requestId: otherId },
    { ...reply(), scope: { userId: otherId, organizationId } },
    { ...reply(), scope: { userId, organizationId: otherId } },
    { ...reply(), action: 'unsubscribe' },
    { ...reply(), token: device.token },
    { ...reply(), subscribed: false },
    { ...reply(), subscribed: 'true' },
  ])('rejects mismatched or extra response fields %#', async (body) => {
    const f = fixture();
    f.fetcher.mockResolvedValue(Response.json(body));
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
  });
  it('accepts a negative scoped status, while unsubscribe cannot confirm a subscribed state', async () => {
    const f = fixture();
    f.fetcher.mockResolvedValueOnce(Response.json(reply('status', false)));
    expect(
      await f.transport.execute('status', device, requestId),
    ).toMatchObject({ kind: 'confirmed', subscribed: false });
    f.fetcher.mockResolvedValueOnce(Response.json(reply('unsubscribe', true)));
    expect(await f.transport.execute('unsubscribe', device, requestId)).toEqual(
      { kind: 'unknown' },
    );
  });
  it('rejects a redirected response and a response from a different URL', async () => {
    const f = fixture();
    const redirected = Response.json(reply());
    Object.defineProperty(redirected, 'redirected', { value: true });
    f.fetcher.mockResolvedValueOnce(redirected);
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
    const other = Response.json(reply());
    Object.defineProperty(other, 'url', { value: 'https://foreign.invalid' });
    f.fetcher.mockResolvedValueOnce(other);
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
  });
  it('bounds actual streamed response bytes and rejects untrusted MIME/JSON', async () => {
    const f = fixture();
    for (const response of [
      new Response('x'.repeat(8193), {
        headers: { 'content-type': 'application/json' },
      }),
      new Response(JSON.stringify(reply()), {
        headers: { 'content-type': 'text/plain' },
      }),
      new Response('{"__proto__":{}}', {
        headers: { 'content-type': 'application/json' },
      }),
      new Response(new Uint8Array([255]), {
        headers: { 'content-type': 'application/json' },
      }),
    ]) {
      f.fetcher.mockResolvedValueOnce(response);
      expect(await f.transport.execute('subscribe', device, requestId)).toEqual(
        { kind: 'unknown' },
      );
    }
  });
  it('retirement while the provider ignores abort resolves unknown without dispatching', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValue(token.promise);
    const pending = f.transport.execute('subscribe', device, requestId);
    f.scope.set(otherId, organizationId);
    expect(await pending).toEqual({ kind: 'unknown' });
    token.resolve('unsigned.fixture.signature');
    await Promise.resolve();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it('rejects late network results after account/org retirement, including an ABA return to the same identity', async () => {
    const f = fixture();
    const response = deferred<Response>();
    f.fetcher.mockReturnValue(response.promise);
    const pending = f.transport.execute('subscribe', device, requestId);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
    f.scope.clear();
    f.scope.set(userId, organizationId);
    response.resolve(Response.json(reply()));
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it('does not start a registration outside the foreground', async () => {
    const f = fixture();
    f.lifecycleEvent(false);
    expect(await f.transport.execute('subscribe', device, requestId)).toEqual({
      kind: 'unknown',
    });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each(['token', 'network', 'body'] as const)(
    'retires the pending %s observation across background and resume',
    async (stage) => {
      const f = fixture();
      const bearer = deferred<string>();
      const network = deferred<Response>();
      if (stage === 'token')
        f.getAccessToken.mockReturnValueOnce(bearer.promise);
      if (stage === 'network') f.fetcher.mockReturnValueOnce(network.promise);
      if (stage === 'body')
        f.fetcher.mockResolvedValueOnce(
          new Response(new ReadableStream(), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      const result = f.transport.execute('subscribe', device, requestId);
      if (stage !== 'token')
        await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
      f.lifecycleEvent(false);
      f.lifecycleEvent(true);
      expect(await result).toEqual({ kind: 'unknown' });
      bearer.resolve('unsigned.fixture.signature');
      network.resolve(Response.json(reply()));
      await Promise.resolve();
      expect(f.fetcher).toHaveBeenCalledTimes(stage === 'token' ? 0 : 1);
      expect(f.listeners.size).toBe(0);
      expect(
        await f.transport.execute('subscribe', device, requestId),
      ).toMatchObject({ kind: 'confirmed' });
    },
  );

  it('does not overlap status/removal with an unresolved registration', async () => {
    const f = fixture();
    const response = deferred<Response>();
    f.fetcher.mockReturnValue(response.promise);
    const pending = f.transport.execute('subscribe', device, requestId);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
    expect(await f.transport.execute('unsubscribe', device, requestId)).toEqual(
      { kind: 'unknown' },
    );
    response.resolve(Response.json(reply()));
    expect(await pending).toMatchObject({ kind: 'confirmed' });
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it('a real deadline settles token, fetch and body adapters that ignore AbortSignal', async () => {
    vi.useFakeTimers();
    for (const stage of ['token', 'fetch', 'body'] as const) {
      const f = fixture();
      if (stage === 'token')
        f.getAccessToken.mockReturnValue(new Promise(() => {}));
      if (stage === 'fetch') f.fetcher.mockReturnValue(new Promise(() => {}));
      if (stage === 'body')
        f.fetcher.mockResolvedValue(
          new Response(new ReadableStream(), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      const pending = f.transport.execute('subscribe', device, requestId);
      await vi.advanceTimersByTimeAsync(20_001);
      expect(await pending).toEqual({ kind: 'unknown' });
      expect(f.fetcher.mock.calls.length).toBe(stage === 'token' ? 0 : 1);
    }
  });
});
