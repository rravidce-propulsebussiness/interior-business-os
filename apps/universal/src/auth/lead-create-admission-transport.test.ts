import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deferred,
  leadCreateAuthFixture,
  leadCreateIds as ids,
} from './lead-create-fixture.test-support';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function fixture() {
  const f = await leadCreateAuthFixture();
  cleanups.push(() => f.parent.close());
  return f;
}
describe('fresh lead create and metadata directory admissions', () => {
  it('binds a complete immutable catalog to the exact read-v2 owner with a fixed GET', async () => {
    const f = await fixture();
    const child = await f.transport.load(ids.draft, 'command');
    child.assertParent(f.parent);
    expect(() => child.assertParent({ ...f.parent })).toThrow();
    const proof = child.proof();
    expect(proof.purpose).toBe('command');
    expect(Object.isFrozen(proof.catalog)).toBe(true);
    expect(f.parent.options.access.kind).toBe('verified');
    if (f.parent.options.access.kind === 'verified')
      expect(
        f.parent.options.access.getAuthority()!.capabilities[0]!.actions,
      ).not.toContain('draft:write');
    const [url, init] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/leads/create/admission');
    expect(new URL(url).searchParams.get('draftId')).toBe(ids.draft);
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  });
  it.each(['draft-directory', 'receipt-directory'] as const)(
    'requests %s without inventing a capture target',
    async (purpose) => {
      const f = await fixture();
      const child = await f.transport.directory(purpose);
      const proof = child.proof();
      expect(proof.purpose).toBe(purpose);
      expect(proof.catalog).toBeNull();
      expect('target' in proof.authority).toBe(false);
      expect(
        new URL(f.request.mock.calls[0]![0]).searchParams.has('draftId'),
      ).toBe(false);
      expect(proof.authority.capabilities[0].actions).toEqual([
        purpose === 'draft-directory' ? 'draft:discover' : 'receipt:discover',
      ]);
    },
  );
  it('keeps receipt recovery free of a creation catalog or draft permission', async () => {
    const f = await fixture();
    const child = await f.transport.load(ids.draft, 'receipt-recovery');
    expect(child.proof().catalog).toBeNull();
    expect(child.proof().authority.capabilities[0].actions).toEqual([
      'receipt:read',
    ]);
  });
  it('retires all dependent handles through a background/foreground cycle', async () => {
    const f = await fixture();
    const child = await f.transport.load(ids.draft, 'command');
    f.transition(false);
    f.transition(true);
    expect(() => child.proof()).toThrow();
    await expect(f.transport.directory('receipt-directory')).rejects.toThrow();
  });
  it('rejects account ABA while provider token acquisition is pending', async () => {
    const f = await fixture();
    const token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const pending = f.transport.load(ids.draft, 'command');
    f.epoch.set(ids.user, ids.lead);
    f.epoch.set(ids.user, ids.org);
    token.resolve('fixture.access.token');
    await expect(pending).rejects.toThrow();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('a later target/directory request fences an older in-flight response across instances', async () => {
    const f = await fixture();
    const first = deferred<Response>();
    f.request.mockImplementationOnce(() => first.promise);
    const earlier = f.transport.load(ids.draft, 'command');
    const rejected = expect(earlier).rejects.toThrow();
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
    const later = await f.create().directory('receipt-directory');
    first.resolve(Response.json(f.wire(f.request.mock.calls[0]![0])));
    await rejected;
    expect(() => later.assertCurrent()).not.toThrow();
  });
  it.each(['generation', 'catalog'] as const)(
    'a new %s retires old children without extending the read owner',
    async (field) => {
      const f = await fixture();
      const first = await f.transport.load(ids.draft, 'command');
      f.request.mockImplementation(async (url) => {
        const value = f.wire(url);
        if (field === 'generation')
          value.authority.createEnrollment.generation = ids.lead;
        else value.authority.catalogEpoch = 'e'.repeat(64);
        return Response.json(value);
      });
      const next = await f.transport.directory('draft-directory');
      expect(() => first.assertCurrent()).toThrow();
      expect(() => next.assertCurrent()).not.toThrow();
      expect(() => f.parent.assertCurrent()).not.toThrow();
    },
  );
  it('rejects a changed catalog that claims the same configuration epoch', async () => {
    const f = await fixture();
    await f.transport.load(ids.draft, 'command');
    f.request.mockImplementation(async (url) => {
      const v = f.wire(url);
      if (v.purpose === 'command') v.catalog.sources[0]!.name = 'Changed';
      return Response.json(v);
    });
    await expect(f.transport.load(ids.source, 'command')).rejects.toThrow();
    expect(() => f.parent.assertCurrent()).toThrow();
  });
  it.each(['older-observation', 'shorter-parent', 'different-parent'] as const)(
    'retires the parent on %s',
    async (change) => {
      const f = await fixture();
      f.request.mockImplementation(async (url) => {
        const v = f.wire(url);
        if (change === 'different-parent')
          v.authority.readAuthority.fingerprint = 'f'.repeat(64);
        if (change === 'shorter-parent')
          v.authority.readAuthority.expiresAt = '2026-12-25T12:14:00.000Z';
        if (change === 'older-observation') {
          v.authority.observedAt = '2026-12-25T11:59:59.000Z';
          v.authority.readAuthority.observedAt = v.authority.observedAt;
          v.authority.readAuthority.expiresAt = '2026-12-25T12:14:59.000Z';
          v.authority.expiresAt = '2026-12-25T12:04:59.000Z';
        }
        return Response.json(v);
      });
      await expect(f.transport.load(ids.draft, 'command')).rejects.toThrow();
      expect(() => f.parent.assertCurrent()).toThrow();
    },
  );
  it('counts token/body delay against the finite child budget', async () => {
    const f = await fixture();
    const token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const pending = f.transport.load(ids.draft, 'command');
    f.setClock(301001);
    token.resolve('fixture.access.token');
    await expect(pending).rejects.toThrow();
  });
  it('an invalid token cannot reach HTTP', async () => {
    const f = await fixture();
    f.getAccessToken.mockResolvedValue('Bearer unsafe');
    await expect(f.transport.directory('draft-directory')).rejects.toThrow();
    expect(f.request).not.toHaveBeenCalled();
  });
  it.each([401, 403, 409, 422])(
    'a current %s observation retires existing children',
    async (status) => {
      const f = await fixture();
      const child = await f.transport.load(ids.draft, 'command');
      f.request.mockResolvedValue(new Response('', { status }));
      await expect(f.transport.directory('draft-directory')).rejects.toThrow();
      expect(() => child.assertCurrent()).toThrow();
    },
  );
  it('rejects an unrelated extra capability and oversized response', async () => {
    const f = await fixture();
    f.request.mockImplementation(async (url) =>
      Response.json({ ...f.wire(url), extra: true }),
    );
    await expect(f.transport.load(ids.draft, 'command')).rejects.toThrow();
    f.request.mockResolvedValue(
      new Response(' '.repeat(262145), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await expect(f.transport.directory('draft-directory')).rejects.toThrow();
  });
  it.each(['command', 'receipt-directory'] as const)(
    'checks the outer %s promise return after retirement',
    async (purpose) => {
      const f = await fixture();
      const runtime = f.transport as unknown as {
        observe(...args: unknown[]): Promise<unknown>;
      };
      const observe = runtime.observe.bind(runtime);
      runtime.observe = async (...args) => {
        const result = await observe(...args);
        queueMicrotask(() => {
          f.transition(false);
          f.transition(true);
        });
        return result;
      };
      const pending =
        purpose === 'command'
          ? f.transport.load(ids.draft, purpose)
          : f.transport.directory(purpose);
      await expect(pending).rejects.toThrow();
    },
  );
  it('rejects duplicate request IDs before provider or network work', async () => {
    const f = await fixture();
    f.requestId.mockReturnValue(ids.request);
    await f.transport.directory('receipt-directory');
    f.request.mockClear();
    f.getAccessToken.mockClear();
    await expect(f.transport.load(ids.draft, 'command')).rejects.toThrow();
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.request).not.toHaveBeenCalled();
  });
  it('does not turn a directory proof into target authority', async () => {
    const f = await fixture();
    f.request.mockImplementation(async (url) => {
      const q = new URL(url);
      q.searchParams.set('purpose', 'draft-directory');
      return Response.json(f.wire(q.toString()));
    });
    await expect(f.transport.load(ids.draft, 'command')).rejects.toThrow();
  });
});
