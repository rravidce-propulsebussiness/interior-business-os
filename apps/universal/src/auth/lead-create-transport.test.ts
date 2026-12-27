import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UniversalLeadCreateRequest } from '@business-os/core/universal-lead-create';
import type { Entry } from '../data/outbox';
import {
  configuration,
  deferred,
  leadAuthPorts,
  leadCreateIds as ids,
  leadCreateWire,
} from './lead-create-fixture.test-support';
import {
  LeadCreateTransport,
  type LeadCreateRequestAuthority,
  type LeadCreateRequestAuthorityResolver,
} from './lead-create-transport';
import type { UniversalFetch } from './scoped-api';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function fixture() {
  const f = leadAuthPorts();
  let live = true;
  const listeners = new Set<() => void>();
  const stop = vi.fn((listener: () => void) => {
    listeners.delete(listener);
  });
  const authorities: LeadCreateRequestAuthority[] = [];
  const resolve = vi.fn<LeadCreateRequestAuthorityResolver>(
    (_entry, action) => {
      const input = leadCreateWire(
        action === 'commit' ? 'command' : 'receipt-recovery',
      );
      const authority: LeadCreateRequestAuthority = {
        origin: input.origin,
        expected: input.expected,
        assertCurrent() {
          if (!live) throw new Error('captured grant retired');
        },
        subscribeRetirement(listener) {
          listeners.add(listener);
          return () => stop(listener);
        },
      };
      authorities.push(authority);
      return authority;
    },
  );
  const confirmed = (input: UniversalLeadCreateRequest) => ({
    version: input.version,
    original: input.original,
    origin: input.origin,
    outcome: 'confirmed',
    receipt: {
      operation: 'lead_create',
      submissionId: input.original.id,
      draftId: input.origin.draftId,
      leadId: ids.lead,
      leadNumber: 'L-CREATE-1',
      committedVersion: 1,
    },
  });
  const request = vi.fn<UniversalFetch>(async (_url, options) =>
    Response.json(confirmed(JSON.parse(options!.body as string))),
  );
  const transport = new LeadCreateTransport(
    configuration,
    f.tokens,
    f.lifecycle,
    resolve,
    request,
  );
  const entry: Entry = {
    ...leadCreateWire().original,
    state: 'sending',
    attempts: 1,
    nextAttemptAt: 0,
    receipt: null,
  };
  return {
    ...f,
    request,
    transport,
    entry,
    resolve,
    authorities,
    confirmed,
    stop,
    unknown: { ...entry, state: 'unknown' as const },
    retire() {
      live = false;
      for (const listener of [...listeners]) listener();
    },
    renew() {
      live = true;
    },
  };
}
describe('lead create retained-original transport', () => {
  it('preserves the complete original text and fixed outer correlation through commit', async () => {
    const f = fixture();
    const result = await f.transport.send(f.entry);
    expect(result.kind).toBe('confirmed');
    const [url, options] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/leads/create/commit');
    const input = JSON.parse(options!.body as string);
    expect(input).toEqual(leadCreateWire());
    expect(input.original.body).toBe(f.entry.body);
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: {
        Authorization: 'Bearer fixture.access.token',
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
    if (result.kind !== 'confirmed') throw new Error('Expected receipt');
    expect(result.receipt.body).toBe(f.entry.body);
    expect(JSON.parse(result.receipt.receipt)).toEqual(
      f.confirmed(input).receipt,
    );
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it('uses a separately admitted receipt purpose and never switches lookup to the writer', async () => {
    const f = fixture();
    const receipt = await f.transport.lookup(f.unknown);
    expect(receipt?.body).toBe(f.entry.body);
    expect(new URL(f.request.mock.calls[0]![0]).pathname).toBe(
      '/api/universal/leads/create/receipt',
    );
    expect(
      JSON.parse(f.request.mock.calls[0]![1]!.body as string).expected.purpose,
    ).toBe('receipt-recovery');
    expect(f.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'unknown' }),
      'receipt',
    );
  });
  it.each([
    { state: 'queued', attempts: 0 },
    { state: 'unknown', attempts: 1 },
    { state: 'sending', attempts: 2 },
    { state: 'confirmed', attempts: 1 },
  ] as const)('does not send $state attempt $attempts', async (state) => {
    const f = fixture();
    expect(await f.transport.send({ ...f.entry, ...state })).toEqual({
      kind: 'unknown',
    });
    expect(f.resolve).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('never sends the same first-attempt original twice', async () => {
    const f = fixture();
    await f.transport.send(f.entry);
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it('keeps absent receipts unknown and does not dispatch during repeated checks', async () => {
    const f = fixture();
    f.request.mockImplementation(async (_url, options) => {
      const input = JSON.parse(options!.body as string);
      return Response.json({
        version: 1,
        original: input.original,
        origin: input.origin,
        outcome: 'unknown',
        receipt: null,
      });
    });
    expect(await f.transport.lookup(f.unknown)).toBeNull();
    expect(await f.transport.lookup(f.unknown)).toBeNull();
    expect(
      f.request.mock.calls.every(([url]) =>
        new URL(url).pathname.endsWith('/receipt'),
      ),
    ).toBe(true);
  });
  it('requires a runtime resolver and matching purpose before token or network work', async () => {
    const f = fixture();
    f.resolve.mockImplementation(() => undefined as never);
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    const wire = leadCreateWire('command');
    f.resolve.mockReturnValue({
      origin: wire.origin,
      expected: wire.expected,
      assertCurrent: () => {},
      subscribeRetirement: () => () => {},
    });
    expect(await f.transport.lookup(f.unknown)).toBeNull();
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('copies the original, correlation and methods once before asynchronous token work', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const body = f.entry.body;
    const sending = f.transport.send(f.entry);
    const authority = f.authorities[0]!;
    (f.entry as { body: string }).body = body.replace(
      'New customer',
      'Changed customer',
    );
    (
      authority.expected as { authorityFingerprint: string }
    ).authorityFingerprint = 'f'.repeat(64);
    (authority as { assertCurrent(): void }).assertCurrent = () => {
      throw new Error('substituted');
    };
    token.resolve('fixture.access.token');
    const result = await sending;
    expect(result.kind).toBe('confirmed');
    const sent = JSON.parse(f.request.mock.calls[0]![1]!.body as string);
    expect(sent.original.body).toBe(body);
    expect(sent.expected.authorityFingerprint).toBe('a'.repeat(64));
  });
  it('a later grant renewal cannot rescue the request captured before retirement', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const sending = f.transport.send(f.entry);
    f.retire();
    f.renew();
    token.resolve('fixture.access.token');
    expect(await sending).toEqual({ kind: 'unknown' });
    expect(f.request).not.toHaveBeenCalled();
  });
  it('rejects synchronous retirement during subscription and cleans the returned observer', async () => {
    const f = fixture();
    const wire = leadCreateWire();
    const stopped = vi.fn();
    f.resolve.mockReturnValue({
      origin: wire.origin,
      expected: wire.expected,
      assertCurrent: () => {},
      subscribeRetirement: (retire) => {
        retire();
        return stopped;
      },
    });
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(f.request).not.toHaveBeenCalled();
  });
  it('aborts pending network work on a foreground loss/resume cycle', async () => {
    const f = fixture();
    const response = deferred<Response>();
    f.request.mockImplementation(() => response.promise);
    const sending = f.transport.send(f.entry);
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
    f.transition(false);
    f.transition(true);
    response.resolve(Response.json(f.confirmed(leadCreateWire())));
    expect(await sending).toEqual({ kind: 'unknown' });
  });
  it('times out a provider that does not finish without sending or retrying', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const sending = f.transport.send(f.entry);
    await vi.advanceTimersByTimeAsync(20001);
    expect(await sending).toEqual({ kind: 'unknown' });
    token.resolve('fixture.access.token');
    expect(f.request).not.toHaveBeenCalled();
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
  });
  it.each([
    'body',
    'origin',
    'authority',
    'draft',
    'submission',
    'extra',
  ] as const)(
    'rejects a confirmed response with mismatched %s',
    async (change) => {
      const f = fixture();
      f.request.mockImplementation(async (_url, options) => {
        const value = f.confirmed(JSON.parse(options!.body as string));
        if (change === 'body') value.original.body += ' ';
        if (change === 'origin') value.origin.catalogEpoch = 'f'.repeat(64);
        if (change === 'authority')
          value.origin.authorizationEpoch = 'e'.repeat(64);
        if (change === 'draft') value.receipt.draftId = ids.source;
        if (change === 'submission') value.receipt.submissionId = ids.source;
        return Response.json(
          change === 'extra' ? { ...value, authority: true } : value,
        );
      });
      expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    },
  );
  it('rejects an invalid token before HTTP dispatch', async () => {
    const f = fixture();
    f.getAccessToken.mockResolvedValue('Bearer unsafe');
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each(['send', 'lookup'] as const)(
    'checks the captured lifetime after the terminal %s microtask',
    async (method) => {
      const f = fixture();
      const runtime = f.transport as unknown as {
        exchange(...arguments_: unknown[]): Promise<unknown>;
      };
      const original = runtime.exchange.bind(runtime);
      runtime.exchange = async (...arguments_) => {
        const result = await original(...arguments_);
        queueMicrotask(() => {
          f.transition(false);
          f.transition(true);
        });
        return result;
      };
      const result = await f.transport[method](
        method === 'send' ? f.entry : f.unknown,
      );
      expect(result).toEqual(method === 'send' ? { kind: 'unknown' } : null);
    },
  );
});
