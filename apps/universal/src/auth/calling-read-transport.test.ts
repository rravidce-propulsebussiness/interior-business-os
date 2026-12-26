import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNIVERSAL_CALLING_RESPONSE_MAX_BYTES } from '@business-os/core/universal-calling-read';
import type { AuthConfiguration } from './config';
import { CallingReadTransport } from './calling-read-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const connectionId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const otherId = '55555555-5555-4555-8555-555555555555';
const callId = 'wacid.example+/==';
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.invalid',
    supabaseUrl: 'https://testproject.supabase.co',
    projectRef: 'testproject',
    publishableKey: 'sb_publishable_fixture',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
const base = {
  version: 1,
  requestId,
  scope: { userId, organizationId },
  connectionId,
};
const event = {
  id: callId,
  event: 'connect',
  direction: 'USER_INITIATED',
  from: '919800000000',
  to: '919800000001',
  timestamp: 1798200000,
  session: { sdp_type: 'offer', sdp: 'fixture SDP' },
};
function events() {
  return {
    ...base,
    action: 'events',
    callId,
    events: [event],
    window: { seconds: 180, complete: false, deletionsAuthoritative: false },
  };
}
function incoming(remainingMs = 40000) {
  return { ...base, action: 'incoming', call: { id: callId, remainingMs } };
}
function fixture(
  config = configuration,
  connection: string | null = connectionId,
) {
  const scope = new SessionEpoch();
  scope.set(userId, organizationId);
  const getAccessToken = vi.fn(async () => 'unsigned.fixture.signature');
  const fetcher = vi.fn<UniversalFetch>(async () => Response.json(events()));
  const now = vi.fn(() => 100);
  let foreground = true;
  const listeners = new Set<() => void>();
  const lifecycle = {
    isForeground: () => foreground,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const lifecycleEvent = (active: boolean) => {
    foreground = active;
    for (const listener of listeners) listener();
  };
  const transport = new CallingReadTransport(
    config,
    { scope, getAccessToken },
    connection,
    lifecycle,
    fetcher,
    now,
  );
  return {
    scope,
    getAccessToken,
    fetcher,
    now,
    transport,
    lifecycle,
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

describe('fixed transient calling read transport', () => {
  it('does not start a read outside the foreground', async () => {
    const f = fixture();
    f.lifecycleEvent(false);
    expect(await f.transport.incoming(requestId)).toEqual({ kind: 'unknown' });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it.each(['token', 'network', 'body'])(
    'rejects a pending %s read across background/resume even if clock and timers pause',
    async (stage) => {
      const f = fixture();
      const token = deferred<string>();
      const network = deferred<Response>();
      if (stage === 'token') f.getAccessToken.mockReturnValue(token.promise);
      if (stage === 'network') f.fetcher.mockReturnValue(network.promise);
      const body: { current?: ReadableStreamDefaultController<Uint8Array> } =
        {};
      if (stage === 'body')
        f.fetcher.mockResolvedValue(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                body.current = controller;
              },
            }),
            { headers: { 'content-type': 'application/json' } },
          ),
        );
      const pending = f.transport.incoming(requestId);
      if (stage !== 'token')
        await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
      // A resumed monotonic clock can still report the original value; lifecycle
      // retirement must reject this response independently of elapsed time.
      f.lifecycleEvent(false);
      f.lifecycleEvent(true);
      token.resolve('unsigned.fixture.signature');
      network.resolve(Response.json(incoming()));
      try {
        body.current?.enqueue(
          new TextEncoder().encode(JSON.stringify(incoming())),
        );
        body.current?.close();
      } catch {
        /* cancelled read */
      }
      expect(await pending).toEqual({ kind: 'unknown' });
      expect(f.listeners.size).toBe(0);
      expect(f.fetcher.mock.calls.length).toBe(stage === 'token' ? 0 : 1);
    },
  );
  it('a foreground blur/resume event still retires the request and a new explicit read can observe fresh data', async () => {
    const f = fixture();
    const result = deferred<Response>();
    f.fetcher.mockReturnValueOnce(result.promise);
    const pending = f.transport.incoming(requestId);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
    f.lifecycleEvent(true);
    result.resolve(Response.json(incoming()));
    expect(await pending).toEqual({ kind: 'unknown' });
    f.fetcher.mockResolvedValueOnce(Response.json(incoming()));
    expect(await f.transport.incoming(requestId)).toEqual({
      kind: 'observed',
      response: incoming(),
    });
  });
  it('makes a bearer-only explicit GET for the exact encoded provider call ID', async () => {
    const f = fixture();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(await f.transport.events(callId, requestId)).toEqual({
      kind: 'observed',
      response: events(),
    });
    const [url, init] = f.fetcher.mock.calls[0]!;
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/api/universal/calling/read');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      action: 'events',
      requestId,
      organizationId,
      connectionId,
      callId,
    });
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(init).not.toHaveProperty('body');
    expect(init.headers).toEqual({
      Authorization: 'Bearer unsigned.fixture.signature',
      Accept: 'application/json',
    });
  });
  it('subtracts the entire request lifetime from an incoming ring window', async () => {
    const f = fixture();
    f.fetcher.mockResolvedValue(Response.json(incoming()));
    f.now.mockReturnValueOnce(100).mockReturnValueOnce(4100);
    expect(await f.transport.incoming(requestId)).toEqual({
      kind: 'observed',
      response: incoming(36000),
    });
  });
  it('does not revive a ring whose remaining lifetime elapsed in transit', async () => {
    const f = fixture();
    f.fetcher.mockResolvedValue(Response.json(incoming(1500)));
    f.now.mockReturnValueOnce(100).mockReturnValueOnce(2100);
    expect(await f.transport.incoming(requestId)).toEqual({
      kind: 'observed',
      response: { ...incoming(), call: null },
    });
  });
  it('retains the non-authoritative empty-window contract', async () => {
    const f = fixture();
    f.fetcher.mockResolvedValue(Response.json({ ...events(), events: [] }));
    expect(await f.transport.events(callId, requestId)).toEqual({
      kind: 'observed',
      response: { ...events(), events: [] },
    });
  });
  it.each([
    { enabled: false, reason: 'missing' } as const,
    { enabled: false, reason: 'production-blocked' } as const,
  ])(
    'does not contact auth/network when staging is unavailable',
    async (config) => {
      const f = fixture(config);
      expect(await f.transport.events(callId, requestId)).toEqual({
        kind: 'unknown',
      });
      expect(f.getAccessToken).not.toHaveBeenCalled();
      expect(f.fetcher).not.toHaveBeenCalled();
    },
  );
  it('requires a valid fixed connection, explicit request ID, call identity and codecs before auth', async () => {
    const f = fixture();
    expect(
      await fixture(configuration, 'invalid').transport.incoming(requestId),
    ).toEqual({ kind: 'unknown' });
    expect(await f.transport.incoming('invalid')).toEqual({ kind: 'unknown' });
    expect(await f.transport.events('x', requestId)).toEqual({
      kind: 'unknown',
    });
    expect(
      await f.transport.events('invalid call identity', requestId),
    ).toEqual({ kind: 'unknown' });
    vi.stubGlobal('TextDecoder', undefined);
    expect(await f.transport.incoming(requestId)).toEqual({ kind: 'unknown' });
    expect(f.getAccessToken).not.toHaveBeenCalled();
  });
  it.each([
    { ...events(), requestId: otherId },
    { ...events(), connectionId: otherId },
    { ...events(), scope: { userId: otherId, organizationId } },
    { ...events(), scope: { userId, organizationId: otherId } },
    { ...events(), callId: 'wacid.other' },
    { ...events(), events: [{ ...event, id: 'wacid.other' }] },
    {
      ...events(),
      window: { seconds: 180, complete: true, deletionsAuthoritative: true },
    },
    { ...events(), control: 'terminate' },
    incoming(),
  ])(
    'rejects mismatched scope, line, request, action or call identity %#',
    async (body) => {
      const f = fixture();
      f.fetcher.mockResolvedValue(Response.json(body));
      expect(await f.transport.events(callId, requestId)).toEqual({
        kind: 'unknown',
      });
    },
  );
  it.each([401, 403, 404, 409, 503])(
    'treats HTTP %i as unknown and never dispatches a control or retry',
    async (status) => {
      const f = fixture();
      f.fetcher.mockResolvedValue(
        Response.json({ error: 'fixture' }, { status }),
      );
      expect(await f.transport.events(callId, requestId)).toEqual({
        kind: 'unknown',
      });
      expect(f.fetcher).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects redirects and responses from a different endpoint', async () => {
    const f = fixture();
    const redirect = Response.json(events());
    Object.defineProperty(redirect, 'redirected', { value: true });
    f.fetcher.mockResolvedValueOnce(redirect);
    expect(await f.transport.events(callId, requestId)).toEqual({
      kind: 'unknown',
    });
    const foreign = Response.json(events());
    Object.defineProperty(foreign, 'url', {
      value: 'https://foreign.invalid/api',
    });
    f.fetcher.mockResolvedValueOnce(foreign);
    expect(await f.transport.events(callId, requestId)).toEqual({
      kind: 'unknown',
    });
  });
  it('bounds real response bytes and validates MIME and strict JSON', async () => {
    const f = fixture();
    for (const response of [
      new Response('x'.repeat(UNIVERSAL_CALLING_RESPONSE_MAX_BYTES + 1), {
        headers: { 'content-type': 'application/json' },
      }),
      new Response(JSON.stringify(events()), {
        headers: { 'content-type': 'text/html' },
      }),
      new Response('{"__proto__":{}}', {
        headers: { 'content-type': 'application/json' },
      }),
    ]) {
      f.fetcher.mockResolvedValueOnce(response);
      expect(await f.transport.events(callId, requestId)).toEqual({
        kind: 'unknown',
      });
    }
  });
  it('rejects account/company retirement during token acquisition without dispatch', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValue(token.promise);
    const pending = f.transport.events(callId, requestId);
    f.scope.set(userId, otherId);
    expect(await pending).toEqual({ kind: 'unknown' });
    token.resolve('unsigned.fixture.signature');
    await Promise.resolve();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.transport.isCurrent()).toBe(false);
  });
  it('rejects late responses after logout and an ABA return to the same account', async () => {
    const f = fixture();
    const result = deferred<Response>();
    f.fetcher.mockReturnValue(result.promise);
    const pending = f.transport.events(callId, requestId);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
    f.scope.clear();
    f.scope.set(userId, organizationId);
    result.resolve(Response.json(events()));
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(await f.transport.incoming(requestId)).toEqual({ kind: 'unknown' });
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it('resolves real deadlines for token, network and body reads that ignore abort', async () => {
    vi.useFakeTimers();
    for (const stage of ['token', 'network', 'body']) {
      const f = fixture();
      if (stage === 'token')
        f.getAccessToken.mockReturnValue(new Promise(() => {}));
      if (stage === 'network') f.fetcher.mockReturnValue(new Promise(() => {}));
      if (stage === 'body')
        f.fetcher.mockResolvedValue(
          new Response(new ReadableStream(), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      const pending = f.transport.events(callId, requestId);
      await vi.advanceTimersByTimeAsync(20001);
      expect(await pending).toEqual({ kind: 'unknown' });
      expect(f.fetcher.mock.calls.length).toBe(stage === 'token' ? 0 : 1);
    }
  });
  it('fails closed on unavailable, reversed or excessive monotonic time', async () => {
    const f = fixture();
    f.now.mockReturnValueOnce(NaN);
    expect(await f.transport.incoming(requestId)).toEqual({ kind: 'unknown' });
    expect(f.fetcher).not.toHaveBeenCalled();
    for (const elapsed of [-1, 20000, Infinity]) {
      f.now.mockReturnValueOnce(100).mockReturnValueOnce(100 + elapsed);
      expect(await f.transport.events(callId, requestId)).toEqual({
        kind: 'unknown',
      });
    }
  });
});

describe('reviewed calling line transport', () => {
  const directory = {
    version: 1,
    requestId,
    scope: { userId, organizationId },
    action: 'lines',
    lines: [connectionId, otherId],
  };

  it('loads line choices through the existing bearer boundary', async () => {
    const f = fixture(configuration, null);
    f.fetcher.mockResolvedValueOnce(Response.json(directory));
    expect(await f.transport.lines(requestId)).toEqual({
      kind: 'observed',
      response: directory,
    });
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      action: 'lines',
      requestId,
      organizationId,
    });
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
  });

  it('rejects invalid directory and call operation combinations before auth', async () => {
    const directoryOwner = fixture(configuration, null);
    const callOwner = fixture();
    expect(await directoryOwner.transport.incoming(requestId)).toEqual({
      kind: 'unknown',
    });
    expect(await callOwner.transport.lines(requestId)).toEqual({
      kind: 'unknown',
    });
    expect(directoryOwner.getAccessToken).not.toHaveBeenCalled();
    expect(callOwner.getAccessToken).not.toHaveBeenCalled();
  });

  it.each([
    { ...directory, lines: [connectionId, connectionId] },
    { ...directory, requestId: otherId },
    { ...directory, scope: { userId, organizationId: otherId } },
    { ...directory, providerToken: 'not allowed' },
    { ...directory, lines: ['invalid'] },
    { ...directory, lines: Array(51).fill(connectionId) },
    incoming(),
  ])('rejects invalid or mismatched directory response %#', async (body) => {
    const f = fixture(configuration, null);
    f.fetcher.mockResolvedValueOnce(Response.json(body));
    expect(await f.transport.lines(requestId)).toEqual({ kind: 'unknown' });
  });

  it('discards line discovery across app background and resume', async () => {
    const f = fixture(configuration, null);
    const result = deferred<Response>();
    f.fetcher.mockReturnValueOnce(result.promise);
    const pending = f.transport.lines(requestId);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
    f.lifecycleEvent(false);
    f.lifecycleEvent(true);
    result.resolve(Response.json(directory));
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(f.listeners.size).toBe(0);
  });
});

describe('explicit calling screen cancellation', () => {
  it('does not dispatch a read whose screen is already retired', async () => {
    const f = fixture(configuration, null);
    const view = new AbortController();
    view.abort();
    expect(await f.transport.lines(requestId, view.signal)).toEqual({
      kind: 'unknown',
    });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it.each(['token', 'network', 'body'] as const)(
    'cancels a pending %s even if the underlying adapter ignores abort',
    async (stage) => {
      const f = fixture();
      const view = new AbortController();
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
      const pending = f.transport.incoming(requestId, view.signal);
      if (stage !== 'token')
        await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
      view.abort();
      expect(await pending).toEqual({ kind: 'unknown' });
      bearer.resolve('unsigned.fixture.signature');
      network.resolve(Response.json(incoming()));
      await Promise.resolve();
      expect(f.fetcher).toHaveBeenCalledTimes(stage === 'token' ? 0 : 1);
      expect(f.listeners.size).toBe(0);
    },
  );
});
