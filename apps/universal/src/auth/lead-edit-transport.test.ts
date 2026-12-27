import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES } from '@business-os/core/universal-lead-edit';
import { claim, holdUnknown, newEntry, type Entry } from '../data/outbox';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import type { AuthConfiguration } from './config';
import {
  LeadEditTransport,
  type LeadEditRequestAuthority,
  type LeadEditRequestAuthorityResolver,
} from './lead-edit-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const leadId = '55555555-5555-4555-8555-555555555555';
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
function claimed() {
  return claim(
    newEntry({
      scope: { userId, organizationId },
      id: submissionId,
      operation: 'lead_edit',
      body: JSON.stringify(
        {
          leadId,
          baseVersion: 4,
          fields: {
            name: '  Example lead  ',
            phone: '+919999999999',
            location: 'Local fixture',
            notes: 'Retain 🧱\n  ',
          },
        },
        null,
        2,
      ),
    }),
    { userId, organizationId },
    100,
  );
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
      operation: 'lead_edit',
      submissionId: entry.id,
      leadId,
      baseVersion: 4,
      committedVersion: 5,
    },
  };
}
function unresolved(entry = claimed()) {
  return { ...confirmation(entry), outcome: 'unknown', receipt: null };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function fixture(
  config: AuthConfiguration = configuration,
  resolveAuthority?: LeadEditRequestAuthorityResolver,
) {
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
  const getAccessToken = vi.fn(async () => 'fixture.access.token');
  const request = vi.fn<UniversalFetch>(async () =>
    Response.json(confirmation()),
  );
  const transport = new LeadEditTransport(
    config,
    { scope, getAccessToken },
    lifecycle,
    request,
    resolveAuthority,
  );
  return {
    scope,
    getAccessToken,
    request,
    transport,
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('captured edit authority throughout one request', () => {
  function grant() {
    let current = true;
    const listeners = new Set<() => void>();
    const stopped = vi.fn();
    const authority: LeadEditRequestAuthority = {
      assertCurrent: vi.fn(() => {
        if (!current) throw new Error('Captured edit grant ended');
      }),
      subscribeRetirement: vi.fn((listener) => {
        listeners.add(listener);
        return () => {
          stopped();
          listeners.delete(listener);
        };
      }),
    };
    return {
      authority,
      listeners,
      stopped,
      setCurrent(value: boolean, notify = true) {
        current = value;
        if (notify) for (const listener of [...listeners]) listener();
      },
    };
  }
  const unresolvedResult = (method: 'send' | 'lookup') =>
    method === 'send' ? { kind: 'unknown' } : null;

  it.each(['send', 'lookup'] as const)(
    'resolves once for %s with a frozen exact entry and releases the observer after return',
    async (method) => {
      const live = grant();
      const resolve = vi.fn<LeadEditRequestAuthorityResolver>(
        () => live.authority,
      );
      const f = fixture(configuration, resolve);
      const token = deferred<string>();
      f.getAccessToken.mockReturnValueOnce(token.promise);
      const entry = claimed();
      const original = structuredClone(entry);
      const pending = f.transport[method](entry);
      expect(resolve).toHaveBeenCalledOnce();
      const [captured, action] = resolve.mock.calls[0]!;
      expect(captured).toEqual(original);
      expect(captured).not.toBe(entry);
      expect(Object.isFrozen(captured)).toBe(true);
      expect(Object.isFrozen(captured.scope)).toBe(true);
      expect(action).toBe(method === 'send' ? 'commit' : 'receipt');
      Object.assign(entry, { body: entry.body + ' ' });
      token.resolve('fixture.access.token');
      const result = await pending;
      if (method === 'send')
        expect(result).toMatchObject({ kind: 'confirmed' });
      else expect(result).toMatchObject({ body: original.body });
      expect(
        JSON.parse(String(f.request.mock.calls[0]![1].body)).original.body,
      ).toBe(original.body);
      expect(resolve).toHaveBeenCalledOnce();
      expect(live.authority.assertCurrent).toHaveBeenCalled();
      expect(live.stopped).toHaveBeenCalledOnce();
      expect(live.listeners.size).toBe(0);
    },
  );

  it.each(['send', 'lookup'] as const)(
    'settles a pending %s token on edit retirement without dispatching or reviving after restoration',
    async (method) => {
      const live = grant();
      const resolve = vi.fn<LeadEditRequestAuthorityResolver>(
        () => live.authority,
      );
      const f = fixture(configuration, resolve);
      const token = deferred<string>();
      f.getAccessToken.mockReturnValueOnce(token.promise);
      const pending = f.transport[method](claimed());
      expect(f.getAccessToken).toHaveBeenCalledOnce();
      live.setCurrent(false);
      live.setCurrent(true, false);
      expect(await pending).toEqual(unresolvedResult(method));
      token.resolve('fixture.access.token');
      await Promise.resolve();
      expect(f.request).not.toHaveBeenCalled();
      expect(live.listeners.size).toBe(0);
      if (method === 'send') {
        expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
        expect(resolve).toHaveBeenCalledOnce();
      }
    },
  );

  it.each(['send', 'lookup'] as const)(
    'rechecks a silently expired %s guard after token resolution before HTTP',
    async (method) => {
      const live = grant();
      const f = fixture(configuration, () => live.authority);
      const token = deferred<string>();
      f.getAccessToken.mockReturnValueOnce(token.promise);
      const pending = f.transport[method](claimed());
      live.setCurrent(false, false);
      token.resolve('fixture.access.token');
      expect(await pending).toEqual(unresolvedResult(method));
      expect(f.request).not.toHaveBeenCalled();
      expect(live.stopped).toHaveBeenCalledOnce();
    },
  );

  it.each(['send', 'lookup'] as const)(
    'aborts %s body reading when the captured edit handle retires',
    async (method) => {
      const live = grant();
      const f = fixture(configuration, () => live.authority);
      const reading = deferred<void>();
      const body = deferred<string>();
      const response = Response.json(confirmation());
      Object.defineProperty(response, 'body', { value: null });
      vi.spyOn(response, 'text').mockImplementation(() => {
        reading.resolve();
        return body.promise;
      });
      f.request.mockResolvedValueOnce(response);
      const pending = f.transport[method](claimed());
      await reading.promise;
      live.setCurrent(false);
      expect(await pending).toEqual(unresolvedResult(method));
      expect(f.request.mock.calls[0]![1].signal?.aborted).toBe(true);
      body.resolve(JSON.stringify(confirmation()));
      await Promise.resolve();
      expect(f.request).toHaveBeenCalledOnce();
      expect(live.listeners.size).toBe(0);
    },
  );

  it.each(['send', 'lookup'] as const)(
    'keeps %s under edit authority through the terminal return microtask',
    async (method) => {
      const live = grant();
      const f = fixture(configuration, () => live.authority);
      const response = Response.json(confirmation());
      Object.defineProperty(response, 'body', { value: null });
      let retired = false;
      const schedule = (remaining: number) =>
        queueMicrotask(() => {
          if (remaining > 0) schedule(remaining - 1);
          else {
            retired = true;
            live.setCurrent(false);
            live.setCurrent(true, false);
          }
        });
      vi.spyOn(response, 'text').mockImplementation(() => {
        schedule(3);
        return Promise.resolve(JSON.stringify(confirmation()));
      });
      f.request.mockResolvedValueOnce(response);
      expect(await f.transport[method](claimed())).toEqual(
        unresolvedResult(method),
      );
      expect(retired).toBe(true);
      expect(live.stopped).toHaveBeenCalledOnce();
      expect(live.listeners.size).toBe(0);
    },
  );

  it.each(['send', 'lookup'] as const)(
    'does not replace a captured %s handle or its check when the resolver changes',
    async (method) => {
      const old = grant();
      const replacement = grant();
      const resolve = vi.fn<LeadEditRequestAuthorityResolver>(
        () => old.authority,
      );
      const f = fixture(configuration, resolve);
      const token = deferred<string>();
      f.getAccessToken.mockReturnValueOnce(token.promise);
      const pending = f.transport[method](claimed());
      resolve.mockImplementation(() => replacement.authority);
      old.setCurrent(false, false);
      Object.assign(old.authority, {
        assertCurrent: replacement.authority.assertCurrent,
      });
      token.resolve('fixture.access.token');
      expect(await pending).toEqual(unresolvedResult(method));
      expect(resolve).toHaveBeenCalledOnce();
      expect(replacement.authority.assertCurrent).not.toHaveBeenCalled();
      expect(f.request).not.toHaveBeenCalled();
      expect(old.listeners.size).toBe(0);
    },
  );

  it.each([
    'missing',
    'wrong-scope',
    'missing-subscription',
    'invalid-unsubscribe',
  ])(
    'fails closed on a %s resolver handle before requesting a token',
    async (kind) => {
      const live = grant();
      const resolve: LeadEditRequestAuthorityResolver = () => {
        if (kind === 'missing')
          return undefined as unknown as LeadEditRequestAuthority;
        if (kind === 'wrong-scope')
          return {
            ...live.authority,
            assertCurrent() {
              throw new Error('Wrong lead or parent');
            },
          };
        if (kind === 'missing-subscription')
          return {
            assertCurrent: live.authority.assertCurrent,
          } as LeadEditRequestAuthority;
        return {
          ...live.authority,
          subscribeRetirement: () => undefined as unknown as () => void,
        };
      };
      const f = fixture(configuration, resolve);
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
      expect(await f.transport.lookup(claimed())).toBeNull();
      expect(f.getAccessToken).not.toHaveBeenCalled();
      expect(f.request).not.toHaveBeenCalled();
    },
  );

  it('cleans up immediate retirement and never treats it as an unguarded request', async () => {
    const stop = vi.fn();
    const resolve: LeadEditRequestAuthorityResolver = () => ({
      assertCurrent() {},
      subscribeRetirement(listener) {
        listener();
        return stop;
      },
    });
    const f = fixture(configuration, resolve);
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('does not resolve edit authority for an undispatched or unsupported entry', async () => {
    const resolve = vi.fn<LeadEditRequestAuthorityResolver>(
      () => grant().authority,
    );
    const f = fixture(configuration, resolve);
    expect(
      await f.transport.send({ ...claimed(), state: 'queued', attempts: 0 }),
    ).toEqual({ kind: 'unknown' });
    expect(
      await f.transport.lookup({
        ...claimed(),
        state: 'cancelled',
        attempts: 0,
      }),
    ).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
});

describe('exact retained lead edit transport', () => {
  it('sends one fixed cookie-free first claim with the unchanged original body', async () => {
    const f = fixture();
    const entry = claimed();
    const outcome = await f.transport.send(entry);
    expect(outcome.kind).toBe('confirmed');
    expect(f.request).toHaveBeenCalledOnce();
    const [url, init] = f.request.mock.calls[0]!;
    expect(url).toBe(
      'https://staging.example.test/api/universal/leads/edit/commit',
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
      original: confirmation().original,
    });
    if (outcome.kind !== 'confirmed') throw new Error('Expected receipt');
    expect(outcome.receipt.body).toBe(entry.body);
    expect(JSON.parse(outcome.receipt.receipt)).toEqual(confirmation().receipt);
  });
  it('recovers only through the read-only receipt route and never interprets absence as retry permission', async () => {
    const f = fixture();
    const entry = holdUnknown(claimed());
    f.request.mockResolvedValueOnce(Response.json(unresolved()));
    expect(await f.transport.lookup(entry)).toBeNull();
    expect(await f.transport.send(entry)).toEqual({ kind: 'unknown' });
    f.request.mockResolvedValueOnce(Response.json(confirmation()));
    expect((await f.transport.lookup(entry))?.body).toBe(entry.body);
    expect(f.request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/universal/leads/edit/receipt',
      '/api/universal/leads/edit/receipt',
    ]);
  });
  it('does not redispatch a first claim, even after an unavailable response', async () => {
    const f = fixture();
    f.request.mockRejectedValueOnce(new Error('connection lost'));
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    expect(f.request).toHaveBeenCalledOnce();
  });
  it.each([
    'id',
    'user',
    'organization',
    'body',
    'lead',
    'base-version',
    'committed-version',
    'extra-field',
  ])('rejects a response with altered %s correlation', async (kind) => {
    const f = fixture();
    const data = confirmation();
    if (kind === 'id') data.original.id = otherId;
    if (kind === 'user') data.original.scope.userId = otherId;
    if (kind === 'organization') data.original.scope.organizationId = otherId;
    if (kind === 'body') data.original.body += ' ';
    if (kind === 'lead') data.receipt.leadId = otherId;
    if (kind === 'base-version') data.receipt.baseVersion++;
    if (kind === 'committed-version') data.receipt.committedVersion++;
    if (kind === 'extra-field') Object.assign(data.receipt, { trusted: true });
    f.request.mockResolvedValueOnce(Response.json(data));
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
  });
  it('canonicalizes receipt object-key ordering without reserializing the original', async () => {
    const f = fixture();
    const data = confirmation();
    const reordered = {
      ...data,
      receipt: Object.fromEntries(Object.entries(data.receipt).reverse()),
    };
    f.request.mockResolvedValueOnce(Response.json(reordered));
    const receipt = await f.transport.lookup(holdUnknown(claimed()));
    expect(receipt?.receipt).toBe(JSON.stringify(data.receipt));
    expect(receipt?.body).toBe(data.original.body);
  });
  it.each([401, 403, 404, 409, 429, 500, 503])(
    'holds HTTP %s as unknown without retry',
    async (status) => {
      const f = fixture();
      f.request.mockResolvedValueOnce(new Response('', { status }));
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
      expect(f.request).toHaveBeenCalledOnce();
    },
  );
  it.each(['token', 'response', 'body'])(
    'settles a timed-out %s adapter that ignores abort',
    async (phase) => {
      vi.useFakeTimers();
      const f = fixture();
      if (phase === 'token')
        f.getAccessToken.mockReturnValueOnce(new Promise(() => {}));
      else if (phase === 'response')
        f.request.mockReturnValueOnce(new Promise(() => {}));
      else
        f.request.mockResolvedValueOnce(
          new Response(new ReadableStream(), {
            headers: { 'content-type': 'application/json' },
          }),
        );
      const pending = f.transport.send(claimed());
      await vi.advanceTimersByTimeAsync(20001);
      expect(await pending).toEqual({ kind: 'unknown' });
    },
  );
  it('cannot dispatch after an account changes while a token is pending', async () => {
    const f = fixture();
    f.getAccessToken.mockReturnValueOnce(new Promise(() => {}));
    const pending = f.transport.send(claimed());
    f.scope.set(userId, otherId);
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(f.request).not.toHaveBeenCalled();
    f.scope.set(userId, organizationId);
    expect(await f.transport.lookup(claimed())).toBeNull();
  });
  it('cannot dispatch in the token-resolution/background transition race', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValueOnce(token.promise);
    const pending = f.transport.send(claimed());
    token.resolve('fixture.access.token');
    queueMicrotask(() => f.transition(false));
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(f.request).not.toHaveBeenCalled();
  });
  it('retains uncertainty after background/resume even when a late response arrives', async () => {
    const f = fixture();
    const response = deferred<Response>();
    f.request.mockReturnValueOnce(response.promise);
    const pending = f.transport.send(claimed());
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
    f.transition(false);
    f.transition(true);
    response.resolve(Response.json(confirmation()));
    expect(await pending).toEqual({ kind: 'unknown' });
    expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    expect(f.request).toHaveBeenCalledOnce();
  });
  it.each([
    { method: 'send', event: 'account' },
    { method: 'send', event: 'background-resume' },
    { method: 'lookup', event: 'account' },
    { method: 'lookup', event: 'background-resume' },
  ] as const)(
    'keeps $method fenced through its public return after a late $event microtask',
    async ({ method, event }) => {
      const f = fixture();
      const response = Response.json(confirmation());
      // Model native fetch's text fallback. The event arrives after body
      // validation, while the public async method still awaits exchange.
      Object.defineProperty(response, 'body', { value: null });
      let transitioned = false;
      const schedule = (remaining: number) =>
        queueMicrotask(() => {
          if (remaining > 0) schedule(remaining - 1);
          else {
            transitioned = true;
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
      f.request.mockResolvedValueOnce(response);
      const result = await f.transport[method](claimed());
      expect(transitioned).toBe(true);
      expect(result).toEqual(method === 'send' ? { kind: 'unknown' } : null);
    },
  );
  it('captures the original before asynchronous token work', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValueOnce(token.promise);
    const entry = claimed();
    const expected = entry.body;
    const pending = f.transport.send(entry);
    Object.assign(entry, { body: entry.body + ' ' });
    token.resolve('fixture.access.token');
    const outcome = await pending;
    expect(outcome.kind).toBe('confirmed');
    expect(
      JSON.parse(String(f.request.mock.calls[0]![1].body)).original.body,
    ).toBe(expected);
    if (outcome.kind === 'confirmed')
      expect(outcome.receipt.body).toBe(expected);
  });
  it.each([
    'pending',
    'retry',
    'already-confirmed',
    'wrong-operation',
    'oversize-field',
    'unknown-field',
  ])(
    'does not send an unsupported %s original and preserves its raw text',
    async (kind) => {
      const f = fixture();
      const entry: Entry = { ...claimed() };
      if (kind === 'pending') Object.assign(entry, { state: 'pending' });
      if (kind === 'retry') Object.assign(entry, { attempts: 2 });
      if (kind === 'already-confirmed')
        Object.assign(entry, { receipt: 'existing receipt' });
      if (kind === 'wrong-operation')
        Object.assign(entry, { operation: 'lead_create' });
      if (kind === 'oversize-field' || kind === 'unknown-field') {
        const body = JSON.parse(entry.body);
        if (kind === 'oversize-field') body.fields.notes = '🧱'.repeat(2001);
        else body.fields.status = 'qualified';
        Object.assign(entry, { body: JSON.stringify(body) });
      }
      const retained = entry.body;
      expect(await f.transport.send(entry)).toEqual({ kind: 'unknown' });
      expect(f.getAccessToken).not.toHaveBeenCalled();
      expect(f.request).not.toHaveBeenCalled();
      expect(entry.body).toBe(retained);
    },
  );
  it.each(['oversize', 'redirect', 'wrong-content-type', 'prototype'])(
    'rejects an invalid %s response',
    async (kind) => {
      const f = fixture();
      let response: Response;
      if (kind === 'oversize')
        response = new Response(
          ' '.repeat(UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES + 1),
          { headers: { 'content-type': 'application/json' } },
        );
      else if (kind === 'wrong-content-type')
        response = new Response(JSON.stringify(confirmation()), {
          headers: { 'content-type': 'text/plain' },
        });
      else if (kind === 'prototype')
        response = new Response('{"__proto__":{}}', {
          headers: { 'content-type': 'application/json' },
        });
      else {
        response = Response.json(confirmation());
        Object.defineProperty(response, 'redirected', { value: true });
      }
      f.request.mockResolvedValueOnce(response);
      expect(await f.transport.send(claimed())).toEqual({ kind: 'unknown' });
    },
  );
  it('cannot call an unconfigured service or start while not foreground', async () => {
    const unconfigured = fixture({ enabled: false, reason: 'missing' });
    expect(await unconfigured.transport.send(claimed())).toEqual({
      kind: 'unknown',
    });
    expect(unconfigured.getAccessToken).not.toHaveBeenCalled();
    const hidden = fixture();
    hidden.transition(false);
    expect(await hidden.transport.lookup(claimed())).toBeNull();
    expect(hidden.request).not.toHaveBeenCalled();
  });
});
