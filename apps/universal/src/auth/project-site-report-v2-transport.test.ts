import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UniversalProjectSiteReportV2Request } from '@business-os/core/universal-project-site-report-admission';
import type { Entry } from '../data/outbox';
import type { AuthConfiguration } from './config';
import {
  configuration,
  deferred,
  projectAuthFixture,
} from './project-gate-fixture.test-support';
import {
  ProjectSiteReportV2Transport,
  type ProjectSiteReportRequestAuthority,
  type ProjectSiteReportRequestAuthorityResolver,
} from './project-site-report-v2-transport';
import type { UniversalFetch } from './scoped-api';
import { parseUniversalSiteReportBody } from '@business-os/core/universal-project-site-report';
import {
  projectSiteReportIds as ids,
  projectSiteReportV2Fixture,
} from '../../../../packages/core/src/universal-project-site-report-admission.test-support';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function fixture(settings: AuthConfiguration = configuration) {
  const f = projectAuthFixture();
  let live = true;
  const listeners = new Set<() => void>();
  const stop = vi.fn((listener: () => void) => {
    listeners.delete(listener);
  });
  const authorities: ProjectSiteReportRequestAuthority[] = [];
  const resolve = vi.fn<ProjectSiteReportRequestAuthorityResolver>(
    (_entry, action) => {
      const input = projectSiteReportV2Fixture(
        action === 'commit' ? 'command' : 'receipt-recovery',
      );
      const authority: ProjectSiteReportRequestAuthority = {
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
  const confirmed = (input: UniversalProjectSiteReportV2Request) => ({
    ...input,
    outcome: 'confirmed',
    receipt: {
      ...parseUniversalSiteReportBody(input.original.body),
      ok: true,
      reportId: ids.entry as string,
      submissionId: input.original.id,
    },
  });
  const request = vi.fn<UniversalFetch>(async (_url, options) =>
    Response.json(confirmed(JSON.parse(options!.body as string))),
  );
  const transport = new ProjectSiteReportV2Transport(
    settings,
    f.tokens,
    f.lifecycle,
    resolve,
    request,
  );
  const entry: Entry = {
    ...projectSiteReportV2Fixture().original,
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
describe('project daily report versioned retained-original transport', () => {
  it('preserves the complete original text and fixed outer correlation through commit', async () => {
    const f = fixture();
    const result = await f.transport.send(f.entry);
    expect(result.kind).toBe('confirmed');
    const [url, options] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe(
      '/api/universal/project-site-report/v2/commit',
    );
    const input = JSON.parse(options!.body as string);
    expect(input).toEqual(projectSiteReportV2Fixture());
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
      '/api/universal/project-site-report/v2/receipt',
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
    f.request.mockImplementation(async (_url, options) =>
      Response.json({
        ...JSON.parse(options!.body as string),
        outcome: 'unknown',
        receipt: null,
      }),
    );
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
    const wire = projectSiteReportV2Fixture('command');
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
      'Build brick wall',
      'Changed wall',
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
    expect(sent.expected.authorityFingerprint).toBe('e'.repeat(64));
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
    const wire = projectSiteReportV2Fixture();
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
    response.resolve(Response.json(f.confirmed(projectSiteReportV2Fixture())));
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
    'project',
    'submission',
    'extra',
  ] as const)(
    'rejects a confirmed response with mismatched %s',
    async (change) => {
      const f = fixture();
      f.request.mockImplementation(async (_url, options) => {
        const value = f.confirmed(JSON.parse(options!.body as string));
        if (change === 'body') value.original.body += ' ';
        if (change === 'origin') value.origin.projectIncarnation = ids.other;
        if (change === 'authority')
          value.expected.authorizationEpoch = 'e'.repeat(64);
        if (change === 'project') value.receipt.projectId = ids.other;
        if (change === 'submission') value.receipt.submissionId = ids.other;
        return Response.json(
          change === 'extra' ? { ...value, authority: true } : value,
        );
      });
      expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    },
  );
  it.each([
    'report_date',
    'worker_count',
    'completed_work',
    'tomorrow_plan',
    'tomorrow_workers',
    'blockers',
    'checks_done',
    'checks_required',
  ] as const)('requires exact canonical receipt field %s', async (field) => {
    const f = fixture();
    f.request.mockImplementation(async (_url, options) => {
      const value = f.confirmed(JSON.parse(options!.body as string));
      value.receipt.values[field] =
        field === 'report_date'
          ? '2026-12-24'
          : field === 'worker_count' || field === 'tomorrow_workers'
            ? '8'
            : value.receipt.values[field] + 'changed';
      return Response.json(value);
    });
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it('recovers an unchanged historical date and target without command admission', async () => {
    const f = fixture();
    const command = parseUniversalSiteReportBody(f.entry.body);
    command.values.report_date = '2024-02-29';
    command.target.context = ids.other;
    const body = JSON.stringify(command, null, 2);
    expect((await f.transport.lookup({ ...f.unknown, body }))?.body).toBe(body);
    expect(f.resolve).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ body, state: 'unknown' }),
      'receipt',
    );
    expect(new URL(f.request.mock.calls[0]![0]).pathname).toBe(
      '/api/universal/project-site-report/v2/receipt',
    );
  });
  it('rejects an invalid token before HTTP dispatch', async () => {
    const f = fixture();
    f.getAccessToken.mockResolvedValue('Bearer unsafe');
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each([401, 403, 409, 422, 429, 500, 503])(
    'holds HTTP %s as uncertain without another dispatch',
    async (status) => {
      const f = fixture();
      f.request.mockResolvedValue(
        Response.json({ error: 'Unavailable' }, { status }),
      );
      expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
      expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
      expect(f.request).toHaveBeenCalledTimes(1);
    },
  );
  it.each([null, {}])('holds malformed receipt response %#', async (data) => {
    const f = fixture();
    f.request.mockResolvedValue(Response.json(data));
    expect(await f.transport.lookup(f.unknown)).toBeNull();
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it.each(['actor', 'organization', 'report', 'target'] as const)(
    'rejects substituted %s in a confirmed response',
    async (field) => {
      const f = fixture();
      f.request.mockImplementation(async (_url, options) => {
        const value = f.confirmed(JSON.parse(options!.body as string));
        if (field === 'actor') value.original.scope.userId = ids.other;
        if (field === 'organization')
          value.original.scope.organizationId = ids.other;
        if (field === 'report') value.receipt.reportId = 'invalid';
        if (field === 'target') value.receipt.target.context = ids.other;
        return Response.json(value);
      });
      expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
      expect(f.request).toHaveBeenCalledTimes(1);
    },
  );
  it.each(['cancelled', 'rejected'])(
    'does not dispatch malformed persisted state %s',
    async (state) => {
      const f = fixture();
      expect(await f.transport.send({ ...f.entry, state } as Entry)).toEqual({
        kind: 'unknown',
      });
      expect(f.resolve).not.toHaveBeenCalled();
      expect(f.request).not.toHaveBeenCalled();
    },
  );
  it('cannot deliver a different operation through report v2', async () => {
    const f = fixture();
    expect(
      await f.transport.send({ ...f.entry, operation: 'gate_add' }),
    ).toEqual({ kind: 'unknown' });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('drops a late response after an account-switch and return', async () => {
    const f = fixture();
    const response = deferred<Response>();
    f.request.mockImplementation(() => response.promise);
    const sending = f.transport.send(f.entry);
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
    f.epoch.set(ids.user, ids.other);
    f.epoch.set(ids.user, ids.organization);
    response.resolve(Response.json(f.confirmed(projectSiteReportV2Fixture())));
    expect(await sending).toEqual({ kind: 'unknown' });
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it('times out an unsettled HTTP request without retry or leaked observers', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.request.mockReturnValue(new Promise(() => {}));
    const sending = f.transport.send(f.entry);
    await vi.advanceTimersByTimeAsync(20_001);
    expect(await sending).toEqual({ kind: 'unknown' });
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it('bounds actual response bytes despite a smaller declared size', async () => {
    const f = fixture();
    f.request.mockResolvedValue(
      Response.json(
        { payload: 'x'.repeat(262145) },
        { headers: { 'content-length': '1' } },
      ),
    );
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it('refuses a disabled environment before authority or token access', async () => {
    const f = fixture({ enabled: false, reason: 'missing' });
    expect(await f.transport.send(f.entry)).toEqual({ kind: 'unknown' });
    expect(f.resolve).not.toHaveBeenCalled();
    expect(f.getAccessToken).not.toHaveBeenCalled();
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
