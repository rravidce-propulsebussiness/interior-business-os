import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROJECT_GATE_ORIGINAL_MAX_UNITS,
  PROJECT_GATE_RESPONSE_MAX_BYTES,
} from '@business-os/core/project-gate';
import { claim, holdUnknown, newEntry, type Entry } from '../data/outbox';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import { ProjectGateTransport } from './project-gate-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const projectId = '55555555-5555-4555-8555-555555555555';
const entryId = '66666666-6666-4666-8666-666666666666';
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://testprojectref.supabase.co',
    projectRef: 'testprojectref',
    publishableKey: 'sb_publishable_test',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
function command() {
  return {
    scope: { userId, organizationId },
    id: submissionId,
    operation: 'gate_add',
    body: JSON.stringify(
      {
        operation: 'gate_add',
        projectId,
        target: {},
        values: {
          kind: 'labour',
          description: '  \tX\t  ',
          notes: 'Retain 🧱\n  ',
        },
      },
      null,
      2,
    ),
  };
}
function claimed() {
  return claim(newEntry(command()), { userId, organizationId }, 100);
}
function confirmation(entry = claimed()) {
  return {
    version: 1,
    outcome: 'confirmed',
    original: {
      scope: { ...entry.scope },
      id: entry.id,
      operation: entry.operation,
      body: entry.body,
    },
    receipt: {
      ok: true,
      operation: 'gate_add',
      projectId,
      entryId,
      submissionId: entry.id,
    },
  };
}
function unresolved(entry = claimed()) {
  return { ...confirmation(entry), outcome: 'unknown', receipt: null };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture(config: AuthConfiguration = configuration) {
  const scope = new SessionEpoch();
  scope.set(userId, organizationId);
  let foreground = true;
  const listeners = new Set<() => void>();
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  let scopeListeners = 0;
  const subscribeScope = scope.subscribe.bind(scope);
  vi.spyOn(scope, 'subscribe').mockImplementation((listener) => {
    scopeListeners++;
    const stop = subscribeScope(listener);
    return () => {
      scopeListeners--;
      stop();
    };
  });
  const getAccessToken = vi.fn(async () => 'fixture.access.token');
  const fetcher = vi.fn<UniversalFetch>(async () =>
    Response.json(confirmation()),
  );
  return {
    scope,
    getAccessToken,
    fetcher,
    lifecycle,
    listenerCount: () => listeners.size,
    scopeListenerCount: () => scopeListeners,
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    transport: new ProjectGateTransport(
      config,
      { scope, getAccessToken },
      lifecycle,
      fetcher,
    ),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fixed canonical project-gate transport', () => {
  it('sends one cookie-free first attempt with the exact immutable serialized original', async () => {
    const f = fixture();
    const original = claimed();
    const outcome = await f.transport.send(original);
    expect(outcome.kind).toBe('confirmed');
    expect(f.fetcher).toHaveBeenCalledOnce();
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(url).toBe(
      'https://staging.example.test/api/universal/project-gate/commit',
    );
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: {
        Authorization: 'Bearer fixture.access.token',
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
    expect(JSON.parse(String(init.body))).toEqual({
      version: 1,
      original: confirmation(original).original,
    });
    expect(JSON.parse(String(init.body)).original.body).toBe(original.body);
    if (outcome.kind === 'confirmed') {
      expect(outcome.receipt).toEqual({
        ...confirmation(original).original,
        receipt: JSON.stringify(confirmation(original).receipt),
      });
      expect(Object.isFrozen(outcome.receipt)).toBe(true);
      expect(Object.isFrozen(outcome.receipt.scope)).toBe(true);
    }
    expect(original.state).toBe('sending');
    expect(original.receipt).toBeNull();
    expect(await f.transport.send(original)).toEqual({ kind: 'unknown' });
    expect(f.fetcher).toHaveBeenCalledOnce();
  });

  it('captures original fields before token waits and never rebuilds them from later caller edits', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValueOnce(token.promise);
    const entry = claimed();
    const before = structuredClone(entry);
    const pending = f.transport.send(entry);
    const changed = entry as unknown as {
      id: string;
      body: string;
      scope: { organizationId: string };
    };
    changed.id = otherId;
    changed.body = '{}';
    changed.scope.organizationId = otherId;
    token.resolve('fixture.access.token');
    const outcome = await pending;
    expect(outcome.kind).toBe('confirmed');
    expect(
      JSON.parse(String(f.fetcher.mock.calls[0]![1].body)).original,
    ).toEqual(confirmation(before).original);
    if (outcome.kind === 'confirmed')
      expect(outcome.receipt.body).toBe(before.body);
  });

  it('only receipt recovery can resolve an unknown entry and missing receipts never authorize resend', async () => {
    const f = fixture();
    const entry = holdUnknown(claimed());
    f.fetcher.mockResolvedValueOnce(Response.json(unresolved(entry)));
    expect(await f.transport.lookup(entry)).toBeNull();
    expect(await f.transport.send(entry)).toEqual({ kind: 'unknown' });
    f.fetcher.mockResolvedValueOnce(Response.json(confirmation(entry)));
    const result = await f.transport.lookup(entry);
    expect(result?.id).toBe(entry.id);
    expect(f.fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/universal/project-gate/receipt',
      '/api/universal/project-gate/receipt',
    ]);
    for (const [, init] of f.fetcher.mock.calls)
      expect(JSON.parse(String(init.body))).toEqual({
        version: 1,
        original: confirmation(entry).original,
      });
  });

  it('serializes exact receipt content consistently across server property ordering', async () => {
    const f = fixture();
    const entry = holdUnknown(claimed());
    const response = confirmation(entry);
    const first = await f.transport.lookup(entry);
    f.fetcher.mockResolvedValueOnce(
      Response.json({
        ...response,
        receipt: {
          submissionId: entry.id,
          entryId,
          projectId,
          operation: 'gate_add',
          ok: true,
        },
      }),
    );
    expect(await f.transport.lookup(entry)).toEqual(first);
  });

  it('holds every HTTP failure, absent confirmation, and network error without retry', async () => {
    const failures = [400, 401, 403, 409, 422, 429, 500, 503].map(
      (status) => new Response('', { status }),
    );
    failures.push(Response.json(unresolved()));
    for (const failure of failures) {
      const f = fixture();
      f.fetcher.mockResolvedValueOnce(failure);
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
      expect(f.fetcher).toHaveBeenCalledOnce();
    }
    const f = fixture();
    f.fetcher.mockRejectedValueOnce(new Error('opaque provider failure'));
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    expect(f.fetcher).toHaveBeenCalledOnce();
  });

  it('rejects wrong scope, original bytes, operation, receipt IDs, versions, and extra response fields', async () => {
    const good = confirmation();
    const bad = [
      { ...good, version: 2 },
      { ...good, outcome: 'proven-uncommitted' },
      {
        ...good,
        original: {
          ...good.original,
          scope: { ...good.original.scope, userId: otherId },
        },
      },
      {
        ...good,
        original: {
          ...good.original,
          scope: { ...good.original.scope, organizationId: otherId },
        },
      },
      { ...good, original: { ...good.original, id: otherId } },
      { ...good, original: { ...good.original, operation: 'other' } },
      {
        ...good,
        original: { ...good.original, body: good.original.body + ' ' },
      },
      { ...good, original: { ...good.original, extra: 'ignored' } },
      { ...good, receipt: { ...good.receipt, ok: false } },
      { ...good, receipt: { ...good.receipt, operation: 'other' } },
      { ...good, receipt: { ...good.receipt, projectId: otherId } },
      { ...good, receipt: { ...good.receipt, submissionId: otherId } },
      { ...good, receipt: { ...good.receipt, entryId: 'invalid' } },
      { ...good, receipt: { ...good.receipt, extra: 'ignored' } },
      { ...good, extra: 'ignored' },
    ];
    for (const response of bad) {
      const f = fixture();
      f.fetcher.mockResolvedValueOnce(Response.json(response));
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
      expect(f.fetcher).toHaveBeenCalledOnce();
    }
  });

  it('does not dispatch invalid originals, unsupported operations, unsafe text, or repeated claims', async () => {
    const entry = claimed();
    const body = JSON.parse(entry.body);
    const invalidEntries: Entry[] = [
      { ...entry, state: 'queued' },
      { ...entry, state: 'unknown' },
      { ...entry, state: 'confirmed' },
      { ...entry, attempts: 2 },
      { ...entry, receipt: 'already saved' },
      { ...entry, operation: 'cmd_create_lead' },
      { ...entry, id: 'invalid' },
      { ...entry, scope: { ...entry.scope, organizationId: otherId } },
      { ...entry, body: '{' },
      { ...entry, body: ' '.repeat(PROJECT_GATE_ORIGINAL_MAX_UNITS + 1) },
      {
        ...entry,
        body: JSON.stringify({ ...body, target: { unexpected: true } }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: { ...body.values, kind: 'other' },
        }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: { ...body.values, description: '  a  ' },
        }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: { ...body.values, description: 'a'.repeat(1501) },
        }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: { ...body.values, notes: 'x'.repeat(3001) },
        }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: { ...body.values, notes: '\u0000' },
        }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: { ...body.values, notes: '\ud800' },
        }),
      },
      {
        ...entry,
        body: JSON.stringify({
          ...body,
          values: {
            ...body.values,
            description: '🧱'.repeat(1500),
            notes: '🧱'.repeat(3000),
          },
        }),
      },
    ];
    for (const invalid of invalidEntries) {
      const f = fixture();
      expect(await f.transport.send(invalid)).toEqual({ kind: 'unknown' });
      expect(f.fetcher).not.toHaveBeenCalled();
      expect(f.getAccessToken).not.toHaveBeenCalled();
    }
  });

  it('keeps unconfigured transports and incomplete encoding runtimes unavailable before token access', async () => {
    const disabled = fixture({ enabled: false, reason: 'missing' });
    expect(await disabled.transport.send(claimed())).toEqual({
      kind: 'unknown',
    });
    expect(await disabled.transport.lookup(holdUnknown(claimed()))).toBeNull();
    expect(disabled.fetcher).not.toHaveBeenCalled();
    expect(disabled.getAccessToken).not.toHaveBeenCalled();
    for (const codec of ['TextEncoder', 'TextDecoder']) {
      const f = fixture();
      vi.stubGlobal(codec, undefined);
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
      expect(f.fetcher).not.toHaveBeenCalled();
      expect(f.getAccessToken).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    }
  });

  it('aborts after an epoch change and cannot reactivate when the same account returns', async () => {
    const f = fixture();
    const response = deferred<Response>();
    f.fetcher.mockReturnValueOnce(response.promise);
    const pending = f.transport.send(claimed());
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledOnce());
    f.scope.set(userId, otherId);
    f.scope.set(userId, organizationId);
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(f.fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
    response.resolve(Response.json(confirmation()));
    expect(await f.transport.send({ ...claimed(), id: otherId })).toEqual({
      kind: 'unknown',
    });
    expect(await f.transport.lookup(holdUnknown(claimed()))).toBeNull();
    expect(f.fetcher).toHaveBeenCalledOnce();
  });

  it('scope retirement while waiting for a token prevents dispatch even after that token arrives', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValueOnce(token.promise);
    const pending = f.transport.send(claimed());
    f.scope.clear();
    expect(await pending).toEqual({ kind: 'unknown' });
    token.resolve('fixture.access.token');
    await Promise.resolve();
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it('deadlines resolve unknown when fetch ignores abort and never schedule another attempt', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const response = deferred<Response>();
    f.fetcher.mockReturnValueOnce(response.promise);
    const pending = f.transport.send(claimed());
    await vi.advanceTimersByTimeAsync(0);
    expect(f.fetcher).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(f.fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(f.fetcher).toHaveBeenCalledOnce();
    response.resolve(Response.json(confirmation()));
  });

  it('token waits also respect the deadline and cannot dispatch after it expires', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValueOnce(token.promise);
    const pending = f.transport.send(claimed());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toEqual({ kind: 'unknown' });
    token.resolve('fixture.access.token');
    await vi.advanceTimersByTimeAsync(0);
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it('a scope change during response streaming cancels the reader and discards the receipt', async () => {
    const f = fixture();
    let cancelled = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        cancel() {
          cancelled++;
        },
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );
    f.fetcher.mockResolvedValueOnce(response);
    const pending = f.transport.send(claimed());
    await vi.waitFor(() => expect(response.body?.locked).toBe(true));
    f.scope.clear();
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(cancelled).toBe(1);
  });

  it('rejects oversized, invalid UTF-8, prototype-bearing, redirected and non-JSON responses', async () => {
    const malformed = [
      Response.json(confirmation(), {
        headers: {
          'Content-Length': String(PROJECT_GATE_RESPONSE_MAX_BYTES + 1),
        },
      }),
      new Response(' '.repeat(PROJECT_GATE_RESPONSE_MAX_BYTES + 1), {
        headers: { 'Content-Type': 'application/json' },
      }),
      new Response(new Uint8Array([0xc3, 0x28]), {
        headers: { 'Content-Type': 'application/json' },
      }),
      new Response('{"__proto__":{}}', {
        headers: { 'Content-Type': 'application/json' },
      }),
      new Response(JSON.stringify(confirmation()), {
        headers: { 'Content-Type': 'text/html' },
      }),
      Response.redirect('https://elsewhere.example.test', 302),
    ];
    for (const response of malformed) {
      const f = fixture();
      f.fetcher.mockResolvedValueOnce(response);
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
      expect(f.fetcher).toHaveBeenCalledOnce();
    }
    const f = fixture();
    f.fetcher.mockResolvedValueOnce({
      status: 200,
      redirected: false,
      url: '',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      body: null,
      text: async () => ' '.repeat(PROJECT_GATE_RESPONSE_MAX_BYTES + 1),
    } as Response);
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
  });
});

describe('project-gate public request lifetime', () => {
  it.each(['send', 'lookup'] as const)(
    'keeps a background %s unavailable before token or network work',
    async (method) => {
      const f = fixture();
      f.transition(false);
      expect(await f.transport[method](claimed())).toEqual(
        method === 'send' ? { kind: 'unknown' } : null,
      );
      expect(f.getAccessToken).not.toHaveBeenCalled();
      expect(f.fetcher).not.toHaveBeenCalled();
      expect(f.listenerCount()).toBe(0);
      expect(f.scopeListenerCount()).toBe(0);
    },
  );

  it.each([
    { method: 'send', phase: 'token' },
    { method: 'send', phase: 'network' },
    { method: 'send', phase: 'body' },
    { method: 'lookup', phase: 'token' },
    { method: 'lookup', phase: 'network' },
    { method: 'lookup', phase: 'body' },
  ] as const)(
    'keeps $method aborted across foreground loss and resume during $phase',
    async ({ method, phase }) => {
      const f = fixture();
      const reached = deferred<void>();
      const token = deferred<string>();
      const network = deferred<Response>();
      const body = deferred<string>();
      if (phase === 'token') {
        f.getAccessToken.mockImplementationOnce(() => {
          reached.resolve();
          return token.promise;
        });
      } else if (phase === 'network') {
        f.fetcher.mockImplementationOnce(() => {
          reached.resolve();
          return network.promise;
        });
      } else {
        const response = Response.json(confirmation());
        Object.defineProperty(response, 'body', { value: null });
        vi.spyOn(response, 'text').mockImplementation(() => {
          reached.resolve();
          return body.promise;
        });
        f.fetcher.mockResolvedValueOnce(response);
      }
      const pending = f.transport[method](claimed());
      await reached.promise;
      expect(f.listenerCount()).toBe(1);
      expect(f.scopeListenerCount()).toBe(1);
      // No clock advance: a paused native clock cannot revive this request.
      f.transition(false);
      f.transition(true);
      expect(await pending).toEqual(
        method === 'send' ? { kind: 'unknown' } : null,
      );
      expect(f.listenerCount()).toBe(0);
      expect(f.scopeListenerCount()).toBe(0);
      token.resolve('fixture.access.token');
      network.resolve(Response.json(confirmation()));
      body.resolve(JSON.stringify(confirmation()));
      await Promise.resolve();
      expect(f.fetcher).toHaveBeenCalledTimes(phase === 'token' ? 0 : 1);
      if (phase !== 'token')
        expect(f.fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
      if (method === 'send') {
        expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
        expect(f.fetcher).toHaveBeenCalledTimes(phase === 'token' ? 0 : 1);
      }
    },
  );

  it.each([
    { method: 'send', event: 'account' },
    { method: 'send', event: 'background-resume' },
    { method: 'lookup', event: 'account' },
    { method: 'lookup', event: 'background-resume' },
  ] as const)(
    'keeps $method guarded through the terminal $event microtask',
    async ({ method, event }) => {
      const f = fixture();
      const response = Response.json(confirmation());
      Object.defineProperty(response, 'body', { value: null });
      let transitioned = false;
      let observersAtRetirement = 0;
      const schedule = (remaining: number) =>
        queueMicrotask(() => {
          if (remaining > 0) schedule(remaining - 1);
          else {
            transitioned = true;
            observersAtRetirement = f.listenerCount() + f.scopeListenerCount();
            if (event === 'account') f.scope.clear();
            else {
              f.transition(false);
              f.transition(true);
            }
          }
        });
      vi.spyOn(response, 'text').mockImplementation(() => {
        schedule(3);
        return Promise.resolve(JSON.stringify(confirmation()));
      });
      f.fetcher.mockResolvedValueOnce(response);
      expect(await f.transport[method](claimed())).toEqual(
        method === 'send' ? { kind: 'unknown' } : null,
      );
      expect(transitioned).toBe(true);
      expect(observersAtRetirement).toBe(2);
      expect(f.listenerCount()).toBe(0);
      expect(f.scopeListenerCount()).toBe(0);
    },
  );

  it('rejects a synchronous lifecycle transition while installing its observer', async () => {
    const f = fixture();
    const subscribe = f.lifecycle.subscribe.bind(f.lifecycle);
    vi.spyOn(f.lifecycle, 'subscribe').mockImplementationOnce((listener) => {
      const stop = subscribe(listener);
      f.transition(false);
      f.transition(true);
      return stop;
    });
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.listenerCount()).toBe(0);
    expect(f.scopeListenerCount()).toBe(0);
  });

  it('cancels an active streamed body on foreground loss without consuming a late receipt', async () => {
    const f = fixture();
    let cancelled = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        cancel() {
          cancelled++;
        },
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );
    f.fetcher.mockResolvedValueOnce(response);
    const pending = f.transport.lookup(holdUnknown(claimed()));
    await vi.waitFor(() => expect(response.body?.locked).toBe(true));
    f.transition(false);
    f.transition(true);
    expect(await pending).toBeNull();
    expect(cancelled).toBe(1);
    expect(f.listenerCount()).toBe(0);
    expect(f.scopeListenerCount()).toBe(0);
    expect(f.fetcher).toHaveBeenCalledOnce();
  });

  it('removes request observers after success, response failure and timeout', async () => {
    const success = fixture();
    expect((await success.transport.send(claimed())).kind).toBe('confirmed');
    expect(success.listenerCount()).toBe(0);
    expect(success.scopeListenerCount()).toBe(0);
    const failure = fixture();
    failure.fetcher.mockResolvedValueOnce(new Response('', { status: 503 }));
    expect(await failure.transport.lookup(claimed())).toBeNull();
    expect(failure.listenerCount()).toBe(0);
    expect(failure.scopeListenerCount()).toBe(0);
    vi.useFakeTimers();
    const timeout = fixture();
    timeout.getAccessToken.mockReturnValueOnce(deferred<string>().promise);
    const pending = timeout.transport.send(claimed());
    expect(timeout.listenerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(timeout.listenerCount()).toBe(0);
    expect(timeout.scopeListenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
