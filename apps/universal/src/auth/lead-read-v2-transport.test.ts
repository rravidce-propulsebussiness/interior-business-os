import { afterEach, describe, expect, it, vi } from 'vitest';
import { leadReadFixture } from '../../../../tests/fixtures/universal-lead-snapshot';
import type {
  Cursor,
  VerifiedDelta,
  VerifiedSnapshot,
} from '../data/record-store';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { AuthClientError } from './errors';
import { LeadSnapshotTransport } from './lead-snapshot-transport';
import {
  LeadReadV2Transport,
  type LeadReadV2Admission,
} from './lead-read-v2-transport';
import {
  bootstrapFixture,
  configuration,
  deltaFixture,
  ids,
  resetFixture,
} from './lead-read-v2-fixture.test-support';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';

const admissions: { close(): void }[] = [];
afterEach(() => {
  for (const admission of admissions.splice(0)) admission.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const scope = new SessionEpoch();
  scope.set(ids.user, ids.organization);
  let clock = 1000,
    sequence = 0,
    foreground = true;
  const listeners = new Set<() => void>();
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const getAccessToken = vi.fn(async () => 'fixture.access.token');
  const reply = (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/delta')) return Response.json(deltaFixture(url));
    const data = path.includes('/v2/') ? bootstrapFixture() : leadReadFixture();
    data.requestId = new URL(url).searchParams.get('requestId')!;
    return Response.json(data);
  };
  const request = vi.fn<UniversalFetch>(async (url) => reply(url));
  const requestId = vi.fn(
    () => `99999999-9999-4999-8999-${String(++sequence).padStart(12, '0')}`,
  );
  const tokens = { scope, getAccessToken };
  const dependencies = {
    request,
    requestId,
    lifecycle,
    monotonic: () => clock,
  };
  const transport = new LeadReadV2Transport(
    configuration,
    tokens,
    dependencies,
  );
  return {
    scope,
    request,
    requestId,
    getAccessToken,
    transport,
    reply,
    v1: () => new LeadSnapshotTransport(configuration, tokens, dependencies),
    v2: () => new LeadReadV2Transport(configuration, tokens, dependencies),
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    clock(value: number) {
      clock = value;
    },
    async load() {
      const admission = await transport.load();
      admissions.push(admission);
      return admission;
    },
  };
}
function fakeStore(admission: LeadReadV2Admission) {
  let cursor: Cursor | null = null;
  let active = true;
  const getAuthority = () =>
    admission.options.access.kind === 'verified'
      ? admission.options.access.getAuthority()
      : null;
  const store = {
    mode: 'verified',
    scope: admission.options.scope,
    isActive: () => active && getAuthority() !== null,
    can: (action: string) =>
      getAuthority()?.capabilities.some((entry) =>
        entry.actions.includes(action as never),
      ) ?? false,
    cursor: vi.fn(async () => cursor),
    replaceSnapshot: vi.fn(
      async (batch: VerifiedSnapshot, guard?: () => void) => {
        guard?.();
        cursor = { ...batch.next };
      },
    ),
    applyDelta: vi.fn(async (batch: VerifiedDelta, guard?: () => void) => {
      guard?.();
      cursor = { ...batch.next };
    }),
    revoke: vi.fn(async () => {
      active = false;
      cursor = null;
    }),
  };
  return store as unknown as ScopedWorkspaceStore & typeof store;
}
async function installed(f: ReturnType<typeof fixture>, limit = 100) {
  const admission = await f.load();
  const store = fakeStore(admission);
  await admission.install(store);
  const sync = admission.createSynchronizer(store, {
    enabled: () => true,
    online: () => true,
    limit,
  });
  return { admission, store, sync };
}

describe('fresh lead read-v2 bootstrap and one authority owner', () => {
  it('asserts the exact successfully installed store without creating a synchronizer', async () => {
    const f = fixture();
    const admission = await f.load();
    const store = fakeStore(admission);
    expect(() => admission.assertInstalled(store)).toThrow();
    store.replaceSnapshot.mockRejectedValueOnce(
      new Error('Storage unavailable'),
    );
    await expect(admission.install(store)).rejects.toThrow(
      'Storage unavailable',
    );
    expect(() => admission.assertInstalled(store)).toThrow();
    await admission.install(store);
    expect(() => admission.assertInstalled(store)).not.toThrow();
    expect(() => admission.assertInstalled(fakeStore(admission))).toThrow();
    expect(store.applyDelta).not.toHaveBeenCalled();
    expect(f.request).toHaveBeenCalledOnce();
  });
  it.each(['closed-store', 'replaced-parent', 'lifecycle'])(
    'rejects an installed store after %s without widening the base v1 contract',
    async (reason) => {
      const f = fixture();
      const admission = await f.load();
      const store = fakeStore(admission);
      await admission.install(store);
      if (reason === 'closed-store') await store.revoke();
      else if (reason === 'lifecycle') {
        f.transition(false);
        f.transition(true);
      } else {
        const replacement = await f.v1().load();
        admissions.push(replacement);
        expect('assertInstalled' in replacement).toBe(false);
      }
      expect(() => admission.assertInstalled(store)).toThrow();
    },
  );
  it('admits only the fixed read projection and installs before creating its existing-engine coordinator', async () => {
    const f = fixture();
    const admission = await f.load();
    const store = fakeStore(admission);
    expect(() =>
      admission.createSynchronizer(store, {
        enabled: () => true,
        online: () => true,
      }),
    ).toThrow();
    await admission.install(store);
    expect(admission.options.access.kind).toBe('verified');
    if (admission.options.access.kind !== 'verified')
      throw new Error('Expected authority');
    expect(
      admission.options.access.getAuthority()?.capabilities[0]?.actions,
    ).toEqual(['record:read', 'projection:replace', 'projection:delta']);
    const sync = admission.createSynchronizer(store, {
      enabled: () => true,
      online: () => true,
    });
    expect(
      admission.createSynchronizer(store, {
        enabled: () => false,
        online: () => false,
      }),
    ).toBe(sync);
    const [url, options] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/leads/v2/snapshot');
    expect(options).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(f.request).toHaveBeenCalledOnce();
  });
  it('replaces v1 and v2 admissions through the same authentication owner without widening v1', async () => {
    const f = fixture();
    const old = await f.v1().load();
    admissions.push(old);
    const next = await f.load();
    expect(() => old.assertCurrent()).toThrow();
    const last = await f.v1().load();
    admissions.push(last);
    expect(() => next.assertCurrent()).toThrow();
    if (last.options.access.kind !== 'verified')
      throw new Error('Expected authority');
    expect(
      last.options.access.getAuthority()?.capabilities[0]?.actions,
    ).toEqual(['record:read', 'projection:replace']);
  });
  it.each([401, 403])(
    'a superseded v2 HTTP%s cannot retire a newer v1 admission',
    async (status) => {
      const f = fixture();
      const gate = deferred<Response>();
      f.request.mockReturnValueOnce(gate.promise);
      const pending = f.transport.load().catch((error: unknown) => error);
      await vi.waitFor(() => expect(f.request).toHaveBeenCalledOnce());
      const current = await f.v1().load();
      admissions.push(current);
      gate.resolve(new Response('', { status }));
      expect(await pending).toBeInstanceOf(AuthClientError);
      expect(() => current.assertCurrent()).not.toThrow();
    },
  );
  it.each(['token', 'response', 'body'])(
    'retires a stalled %s read even when the adapter ignores abort',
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
      const pending = f.transport.load().catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20001);
      expect(await pending).toBeInstanceOf(AuthClientError);
    },
  );
  it('rejects queued dispatch after a token/background microtask race', async () => {
    const f = fixture();
    const token = deferred<string>();
    f.getAccessToken.mockReturnValueOnce(token.promise);
    const pending = f.transport.load().catch((error: unknown) => error);
    token.resolve('fixture.access.token');
    queueMicrotask(() => f.transition(false));
    expect(await pending).toBeInstanceOf(AuthClientError);
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each(['account', 'background-resume'])(
    'keeps bootstrap ownership through the public return after a late %s microtask',
    async (event) => {
      const f = fixture();
      let transitioned = false;
      f.request.mockImplementationOnce(async (url) => {
        const value = bootstrapFixture();
        value.requestId = new URL(url).searchParams.get('requestId')!;
        const response = Response.json(value);
        Object.defineProperty(response, 'body', { value: null });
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
          // Native text completion can retire the owner after body validation
          // while the public method still awaits its private HTTP exchange.
          schedule(3);
          return Promise.resolve(JSON.stringify(value));
        });
        return response;
      });
      await expect(f.load()).rejects.toBeInstanceOf(AuthClientError);
      expect(transitioned).toBe(true);
    },
  );
  it.each(['request', 'scope', 'issuer', 'partial', 'extra', 'branch'])(
    'rejects an invalid %s bootstrap without local admission',
    async (kind) => {
      const f = fixture();
      f.request.mockImplementationOnce(async (url) => {
        const value = bootstrapFixture();
        value.requestId = new URL(url).searchParams.get('requestId')!;
        if (kind === 'request') value.requestId = ids.other;
        if (kind === 'scope') value.scope.organizationId = ids.other;
        if (kind === 'issuer')
          Object.assign(value.authority, {
            issuer: 'business-os/universal-lead-read-v1',
          });
        if (kind === 'partial')
          Object.assign(value.snapshot, { complete: false });
        if (kind === 'extra')
          Object.assign(value.authority.capabilities[0], { write: true });
        if (kind === 'branch')
          value.authority.context.grants[0]!.scope = {
            kind: 'branch',
            branchId: ids.other,
          };
        return Response.json(value);
      });
      await expect(f.load()).rejects.toMatchObject({
        code: 'INVALID_RESPONSE',
      });
    },
  );
  it('fails missing configuration and reused request identity without another network read', async () => {
    const f = fixture();
    f.requestId.mockReturnValue(ids.request);
    await f.load();
    await expect(f.load()).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(f.request).toHaveBeenCalledOnce();
    const scope = new SessionEpoch();
    scope.set(ids.user, ids.organization);
    const unavailable = new LeadReadV2Transport(
      { enabled: false, reason: 'missing' },
      { scope, getAccessToken: f.getAccessToken },
      {
        request: f.request,
        requestId: () => ids.other,
        lifecycle: { isForeground: () => true, subscribe: () => () => {} },
      },
    );
    await expect(unavailable.load()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(f.request).toHaveBeenCalledOnce();
  });
});

describe('bounded lead delta through the existing feed coordinator', () => {
  it('uses the exact stored decimal cursor, original epochs and copied scoped upsert bodies', async () => {
    const f = fixture();
    const { store, sync } = await installed(f, 2);
    expect(await sync.refresh()).toBe('updated');
    const query = new URL(f.request.mock.calls[1]![0]).searchParams;
    expect(query.get('afterRevision')).toBe('9007199254740993');
    expect(query.get('authorityFingerprint')).toBe(
      bootstrapFixture().authority.fingerprint,
    );
    expect(query.get('authorizationEpoch')).toBe(
      bootstrapFixture().authority.epochs.authorization,
    );
    expect(query.get('limit')).toBe('2');
    expect(store.applyDelta).toHaveBeenCalledOnce();
    const batch = store.applyDelta.mock.calls[0]![0];
    expect(batch.expected?.revision).toBe('9007199254740993');
    expect(batch.next.revision).toBe('9007199254740994');
    expect(batch.upsertIds).toEqual([ids.record]);
    expect(batch.deleteIds).toEqual([]);
    expect(batch.records[0]?.target).toEqual({ branchId: ids.other });
  });
  it('applies only explicit tombstones and never deletes absent page rows', async () => {
    const f = fixture();
    const { store, sync } = await installed(f);
    f.request.mockImplementationOnce(async (url) => {
      const value = deltaFixture(url);
      if (value.delta.kind !== 'delta') throw new Error('Expected delta');
      value.delta.changes[0]!.action = 'delete';
      value.delta.records = [];
      value.delta.recordCount = 0;
      return Response.json(value);
    });
    expect(await sync.refresh()).toBe('updated');
    expect(store.applyDelta.mock.calls[0]![0].deleteIds).toEqual([ids.record]);
    expect(store.applyDelta.mock.calls[0]![0].records).toEqual([]);
  });
  it('never renews the original lease from a fresh no-change delta', async () => {
    const f = fixture();
    const { admission, store, sync } = await installed(f);
    const expiry = admission.expiresAt;
    f.request.mockImplementationOnce(async (url) => {
      const value = deltaFixture(url, false);
      value.authority.observedAt = '2026-12-25T12:01:00.000Z';
      value.authority.expiresAt = '2026-12-25T12:16:00.000Z';
      return Response.json(value);
    });
    expect(await sync.refresh()).toBe('unchanged');
    expect(admission.expiresAt).toBe(expiry);
    expect(store.applyDelta).not.toHaveBeenCalled();
    f.clock(901000);
    expect(() => admission.assertCurrent()).toThrow();
    expect(await sync.refresh()).toBe('revoked');
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it.each(['earlier-expiry', 'clock-rollback', 'changed-context', 'reset'])(
    'retires instead of trusting %s under the older lease',
    async (kind) => {
      const f = fixture();
      const { admission, store, sync } = await installed(f);
      f.request.mockImplementationOnce(async (url) => {
        const value = kind === 'reset' ? resetFixture(url) : deltaFixture(url);
        if (kind === 'earlier-expiry')
          value.authority.expiresAt = '2026-12-25T12:10:00.000Z';
        if (kind === 'clock-rollback')
          value.authority.observedAt = '2026-12-25T11:59:59.000Z';
        if (kind === 'changed-context')
          value.authority.context.membershipId = ids.other;
        return Response.json(value);
      });
      expect(await sync.refresh()).toBe('revoked');
      expect(store.revoke).toHaveBeenCalledOnce();
      expect(store.applyDelta).not.toHaveBeenCalled();
      expect(() => admission.assertCurrent()).toThrow();
      expect(
        f.request.mock.calls.map(([url]) => new URL(url).pathname),
      ).toEqual([
        '/api/universal/leads/v2/snapshot',
        '/api/universal/leads/v2/delta',
      ]);
    },
  );
  it.each([401, 403, 409])(
    'retires the exact current admission on HTTP%s',
    async (status) => {
      const f = fixture();
      const { store, sync } = await installed(f);
      f.request.mockResolvedValueOnce(new Response('', { status }));
      expect(await sync.refresh()).toBe('revoked');
      expect(store.revoke).toHaveBeenCalledOnce();
      expect(store.applyDelta).not.toHaveBeenCalled();
    },
  );
  it.each(['scope', 'cursor', 'epochs', 'missing-body', 'invented-delete'])(
    'holds malformed %s without touching the durable cursor',
    async (kind) => {
      const f = fixture();
      const { store, sync } = await installed(f);
      f.request.mockImplementationOnce(async (url) => {
        const value = deltaFixture(url);
        if (value.delta.kind !== 'delta') throw new Error('Expected delta');
        if (kind === 'scope') value.scope.userId = ids.other;
        if (kind === 'cursor')
          value.expected.cursor.revision = '9007199254740992';
        if (kind === 'epochs')
          value.expected.epochs.authorization = 'd'.repeat(64);
        if (kind === 'missing-body') {
          value.delta.records = [];
          value.delta.recordCount = 0;
        }
        if (kind === 'invented-delete')
          value.delta.changes[0]!.action = 'delete';
        return Response.json(value);
      });
      expect(await sync.refresh()).toBe('error');
      expect(store.applyDelta).not.toHaveBeenCalled();
      expect(await store.cursor('lead')).toEqual(
        bootstrapFixture().snapshot.cursor,
      );
    },
  );
  it('does not dispatch a second refresh while the existing coordinator owns a page', async () => {
    const f = fixture();
    const { sync } = await installed(f);
    const gate = deferred<Response>();
    f.request.mockReturnValueOnce(gate.promise);
    const pending = sync.refresh();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    expect(await sync.refresh()).toBe('busy');
    gate.resolve(f.reply(f.request.mock.calls[1]![0]));
    expect(await pending).toBe('updated');
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it('retains background retirement through a late response and requires a fresh bootstrap', async () => {
    const f = fixture();
    const { sync, store } = await installed(f);
    const gate = deferred<Response>();
    f.request.mockReturnValueOnce(gate.promise);
    const pending = sync.refresh();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    f.transition(false);
    f.transition(true);
    gate.resolve(f.reply(f.request.mock.calls[1]![0]));
    expect(await pending).toBe('revoked');
    expect(store.applyDelta).not.toHaveBeenCalled();
    expect(await sync.refresh()).toBe('revoked');
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it.each(['account', 'background-resume'])(
    'does not report an updated page after %s during the coordinator return gap',
    async (event) => {
      const f = fixture();
      const { sync, store } = await installed(f);
      store.applyDelta.mockImplementationOnce(async (_batch, guard) => {
        guard?.();
        // Model retirement just after a storage operation has completed but
        // before the public coordinator caller receives the async result.
        queueMicrotask(() => {
          if (event === 'account') f.scope.clear();
          else {
            f.transition(false);
            f.transition(true);
          }
        });
      });
      expect(await sync.refresh()).toBe('revoked');
      expect(store.revoke).toHaveBeenCalledOnce();
      expect(store.isActive()).toBe(false);
    },
  );
  it('does not allow a stale denied delta to revoke a newer v1 admission', async () => {
    const f = fixture();
    const { sync } = await installed(f);
    const gate = deferred<Response>();
    f.request.mockReturnValueOnce(gate.promise);
    const pending = sync.refresh();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    const next = await f.v1().load();
    admissions.push(next);
    gate.resolve(new Response('', { status: 403 }));
    await pending;
    expect(() => next.assertCurrent()).not.toThrow();
  });
  it('uses existing backoff for network errors and never schedules its own polling', async () => {
    const f = fixture();
    const { sync } = await installed(f);
    f.request.mockRejectedValueOnce(new Error('Offline'));
    expect(await sync.refresh()).toBe('error');
    expect(sync.nextAllowedAt()).toBeGreaterThan(
      Date.parse(bootstrapFixture().authority.observedAt),
    );
    expect(await sync.refresh()).toBe('blocked');
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it('stops a monotonic rollback before fetching another page', async () => {
    const f = fixture();
    const { sync, store } = await installed(f);
    f.clock(999);
    expect(await sync.refresh()).toBe('revoked');
    expect(store.applyDelta).not.toHaveBeenCalled();
    expect(f.request).toHaveBeenCalledOnce();
  });
});
