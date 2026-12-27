import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  leadReadFixture,
  leadReadFixtureIds as ids,
} from '../../../../tests/fixtures/universal-lead-snapshot';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import type { AuthConfiguration } from './config';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import {
  LeadSnapshotTransport,
  type LeadReadAdmission,
} from './lead-snapshot-transport';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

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
const admissions: LeadReadAdmission[] = [];
afterEach(() => {
  for (const value of admissions.splice(0)) value.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function fixture() {
  const scope = new SessionEpoch();
  scope.set(ids.user, ids.organization);
  let clock = 1000;
  let foreground = true;
  const lifecycleListeners = new Set<() => void>();
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      lifecycleListeners.add(listener);
      return () => {
        lifecycleListeners.delete(listener);
      };
    },
  };
  const getAccessToken = vi.fn(async () => 'fixture.access.token');
  const request = vi.fn<UniversalFetch>(async () =>
    Response.json(leadReadFixture()),
  );
  const requestId = vi.fn<() => string>(() => ids.request);
  const transport = new LeadSnapshotTransport(
    configuration,
    { scope, getAccessToken },
    {
      request,
      requestId,
      lifecycle,
      monotonic: () => clock,
    },
  );
  return {
    scope,
    request,
    requestId,
    getAccessToken,
    transport,
    lifecycle,
    setForeground(value: boolean) {
      foreground = value;
      for (const listener of [...lifecycleListeners]) listener();
    },
    setClock: (value: number) => {
      clock = value;
    },
    async load() {
      const value = await transport.load();
      admissions.push(value);
      return value;
    },
  };
}
function store(overrides: Record<string, unknown> = {}) {
  return {
    mode: 'verified',
    scope: { userId: ids.user, organizationId: ids.organization },
    cursor: vi.fn(async () => null),
    replaceSnapshot: vi.fn(async (_batch: unknown, guard?: () => void) => {
      guard?.();
    }),
    ...overrides,
  } as unknown as ScopedWorkspaceStore;
}

describe('fresh scoped lead read admission', () => {
  it('requests one fixed cookie-free GET and grants only root lead reads and replacement', async () => {
    const f = fixture();
    const value = await f.load();
    expect(f.request).toHaveBeenCalledOnce();
    const [url, init] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/leads/snapshot');
    expect(new URL(url).searchParams.get('requestId')).toBe(ids.request);
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    expect(init.body).toBeUndefined();
    expect(value.options.access.kind).toBe('verified');
    if (value.options.access.kind !== 'verified')
      throw Error('Expected authority');
    const authority = value.options.access.getAuthority()!;
    expect(authority.capabilities).toEqual([
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['record:read', 'projection:replace'],
      },
    ]);
    expect(authority.issuedAt).toBe(
      Date.parse(leadReadFixture().authority.observedAt),
    );
    expect(authority.expiresAt).toBe(
      Date.parse(leadReadFixture().authority.expiresAt),
    );
    expect(Object.isFrozen(authority.capabilities[0]?.actions)).toBe(true);
  });
  it('installs original root rows with explicit fingerprint, projection and branch metadata', async () => {
    const f = fixture();
    const response = leadReadFixture();
    response.snapshot.records[0]!.branch_id = ids.other;
    f.request.mockResolvedValueOnce(Response.json(response));
    const value = await f.load();
    const target = store();
    await value.install(target);
    expect(target.replaceSnapshot).toHaveBeenCalledWith(
      {
        scope: response.scope,
        domain: 'lead',
        authorityFingerprint: 'a'.repeat(64),
        projection: 'lead-root-v1',
        expected: null,
        next: response.snapshot.cursor,
        records: [
          {
            id: ids.record,
            body: JSON.stringify(response.snapshot.records[0]),
            target: { branchId: ids.other },
          },
        ],
      },
      expect.any(Function),
    );
  });
  it('counts provider, network and parse time against the original deadline', async () => {
    const f = fixture();
    f.request.mockImplementationOnce(async () => {
      f.setClock(301000);
      return Response.json(leadReadFixture());
    });
    const value = await f.load();
    const observed = Date.parse(leadReadFixture().authority.observedAt);
    expect(value.options.now!()).toBe(observed + 300000);
    f.setClock(901000);
    expect(() => value.assertCurrent()).toThrow();
    if (value.options.access.kind !== 'verified')
      throw Error('Expected authority');
    expect(value.options.access.getAuthority()).toBeNull();
  });
  it('rejects an admission whose original interval was consumed before response arrival', async () => {
    const f = fixture();
    f.request.mockImplementationOnce(async () => {
      f.setClock(901000);
      return Response.json(leadReadFixture());
    });
    await expect(f.load()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  });
  it('cannot extend authority by changing device wall time or rolling back the monotonic source', async () => {
    const f = fixture();
    const value = await f.load();
    const initial = value.options.now!();
    vi.spyOn(Date, 'now').mockReturnValue(0);
    f.setClock(2000);
    expect(value.options.now!()).toBe(initial + 1000);
    f.setClock(1500);
    expect(() => value.assertCurrent()).toThrow();
    f.setClock(3000);
    expect(() => value.assertCurrent()).toThrow();
  });
  it('retires once on account change and cannot revive in the same account after sign-in', async () => {
    const f = fixture();
    const value = await f.load();
    const retired = vi.fn();
    value.subscribeRetirement(retired);
    f.scope.clear();
    f.scope.set(ids.user, ids.organization);
    expect(retired).toHaveBeenCalledOnce();
    expect(() => value.assertCurrent()).toThrow();
    await expect(f.transport.load()).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
  });
  it('notifies retirement when the in-memory deadline timer expires', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const value = await f.load();
    const retired = vi.fn();
    value.subscribeRetirement(retired);
    await vi.advanceTimersByTimeAsync(900000);
    expect(retired).toHaveBeenCalledOnce();
    expect(() => value.assertCurrent()).toThrow();
  });
  it('blocks a late cursor result before snapshot storage if the account changes', async () => {
    const f = fixture();
    const value = await f.load();
    let release!: () => void;
    const target = store({
      cursor: vi.fn(
        () =>
          new Promise<null>((resolve) => {
            release = () => resolve(null);
          }),
      ),
    });
    const installing = value.install(target);
    const rejected = expect(installing).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    f.scope.set(ids.user, ids.other);
    release();
    await rejected;
    expect(target.replaceSnapshot).not.toHaveBeenCalled();
  });
  it.each(['fixture', 'wrong-company'])(
    'rejects a %s storage owner before reading its cursor',
    async (kind) => {
      const f = fixture();
      const value = await f.load();
      const target = store(
        kind === 'fixture'
          ? { mode: 'fixture' }
          : { scope: { userId: ids.user, organizationId: ids.other } },
      );
      await expect(value.install(target)).rejects.toMatchObject({
        code: 'SESSION_CHANGED',
      });
      expect(target.cursor).not.toHaveBeenCalled();
    },
  );
  it.each(['token', 'response', 'body'])(
    'a timed-out %s adapter settles even when it ignores abort',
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
      const result = expect(f.load()).rejects.toMatchObject({
        code: 'NETWORK_UNAVAILABLE',
      });
      await vi.advanceTimersByTimeAsync(20001);
      await result;
    },
  );
  it('aborts a pending token operation immediately when the captured organization changes', async () => {
    const f = fixture();
    f.getAccessToken.mockReturnValueOnce(new Promise(() => {}));
    const result = expect(f.load()).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    f.scope.set(ids.user, ids.other);
    await result;
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each([401, 403, 409, 503])(
    'does not retry status %s or produce authority from it',
    async (status) => {
      const f = fixture();
      f.request.mockResolvedValueOnce(new Response('', { status }));
      await expect(f.load()).rejects.toThrow();
      expect(f.request).toHaveBeenCalledOnce();
    },
  );
  it('rejects a stale request echo and a repeated request ID', async () => {
    const f = fixture();
    const data = leadReadFixture();
    data.requestId = ids.other;
    f.request.mockResolvedValueOnce(Response.json(data));
    await expect(f.load()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    await expect(f.load()).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(f.request).toHaveBeenCalledOnce();
  });
  it('cannot send a request when staging authentication is unconfigured', async () => {
    const f = fixture();
    const transport = new LeadSnapshotTransport(
      { enabled: false, reason: 'missing' },
      f,
      { requestId: f.requestId, request: f.request, lifecycle: f.lifecycle },
    );
    await expect(transport.load()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each([401, 403])(
    'a fresh %s retires the previous authority across transport instances',
    async (status) => {
      const f = fixture();
      const first = await f.load();
      const retired = vi.fn();
      first.subscribeRetirement(retired);
      const secondRequest = vi.fn<UniversalFetch>(
        async () => new Response('', { status }),
      );
      const next = new LeadSnapshotTransport(configuration, f, {
        requestId: () => ids.other,
        request: secondRequest,
        lifecycle: f.lifecycle,
        monotonic: () => 2000,
      });
      await expect(next.load()).rejects.toThrow();
      expect(retired).toHaveBeenCalledOnce();
      expect(() => first.assertCurrent()).toThrow();
    },
  );
  it('a newer accepted proof retires the earlier fingerprint before returning', async () => {
    const f = fixture();
    const first = await f.load();
    const response = leadReadFixture();
    response.requestId = ids.other;
    response.authority.fingerprint = 'b'.repeat(64);
    f.requestId.mockReturnValueOnce(ids.other);
    f.request.mockResolvedValueOnce(Response.json(response));
    const second = await f.load();
    expect(() => first.assertCurrent()).toThrow();
    second.assertCurrent();
    expect(
      second.options.access.kind === 'verified' &&
        second.options.access.fingerprint,
    ).toBe('b'.repeat(64));
  });
  it('an older overlapping response cannot restore a superseded fingerprint', async () => {
    const f = fixture();
    let release!: (value: Response) => void;
    f.request.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const older = f.load();
    const blocked = expect(older).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
    const response = leadReadFixture();
    response.requestId = ids.other;
    response.authority.fingerprint = 'b'.repeat(64);
    f.requestId.mockReturnValueOnce(ids.other);
    f.request.mockResolvedValueOnce(Response.json(response));
    const newer = await f.load();
    release(Response.json(leadReadFixture()));
    await blocked;
    newer.assertCurrent();
  });
  it('a background transition retires authority even if the monotonic clock stopped during sleep', async () => {
    const f = fixture();
    const value = await f.load();
    const retired = vi.fn();
    value.subscribeRetirement(retired);
    f.setForeground(false);
    f.setForeground(true);
    expect(retired).toHaveBeenCalledOnce();
    expect(() => value.assertCurrent()).toThrow();
    if (value.options.access.kind !== 'verified')
      throw Error('Expected authority');
    expect(value.options.access.getAuthority()).toBeNull();
  });
  it('does not dispatch when backgrounding occurs between token resolution and its continuation', async () => {
    const f = fixture();
    let release!: (token: string) => void;
    f.getAccessToken.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const result = expect(f.load()).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    release('fixture.access.token');
    queueMicrotask(() => f.setForeground(false));
    await result;
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each([401, 403])(
    'an older late %s cannot retire a newer accepted fingerprint',
    async (status) => {
      const f = fixture();
      let release!: (response: Response) => void;
      f.request.mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const older = expect(f.load()).rejects.toMatchObject({
        code: 'SESSION_CHANGED',
      });
      await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
      const response = leadReadFixture();
      response.requestId = ids.other;
      response.authority.fingerprint = 'b'.repeat(64);
      f.requestId.mockReturnValueOnce(ids.other);
      f.request.mockResolvedValueOnce(Response.json(response));
      const newer = await f.load();
      const retired = vi.fn();
      newer.subscribeRetirement(retired);
      release(new Response('', { status }));
      await older;
      expect(retired).not.toHaveBeenCalled();
      newer.assertCurrent();
    },
  );
  it('backgrounding aborts a pending adapter and a hidden page cannot start admission', async () => {
    const f = fixture();
    f.getAccessToken.mockReturnValueOnce(new Promise(() => {}));
    const result = expect(f.load()).rejects.toThrow();
    f.setForeground(false);
    await result;
    await expect(f.load()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(f.request).not.toHaveBeenCalled();
  });
});
