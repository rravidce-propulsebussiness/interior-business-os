import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceReadAdmission } from './workspace-read-owner';
import { getLeadAuthorityOwner } from './lead-read-admission';
import {
  deferred,
  projectAuthFixture,
  projectGateIds as ids,
  projectStoreFixture,
} from './project-gate-fixture.test-support';

const handles: { close(): void }[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function opened(f = projectAuthFixture()) {
  const parent = await f.transport.load(ids.project);
  handles.push(parent);
  return { f, parent };
}
describe('exact-project authenticated parent and child transport', () => {
  it('installs only the exact header for assigned staff without CRM grants', async () => {
    const { f, parent } = await opened();
    const access = parent.options.access;
    expect(access.kind).toBe('verified');
    if (access.kind !== 'verified') throw new Error('Expected verified parent');
    expect(access.getAuthority()?.capabilities).toEqual([
      {
        module: 'projects',
        domain: 'project',
        projection: 'project-gate-header-v1',
        scope: { kind: 'project', projectId: ids.project },
        actions: ['record:read', 'projection:replace'],
      },
    ]);
    expect(parent.recordCount).toBe(1);
    const { store, snapshots } = projectStoreFixture(parent);
    expect(() => parent.assertInstalled(store)).toThrow();
    await parent.install(store);
    expect(() => parent.assertInstalled(store)).not.toThrow();
    expect(snapshots).toMatchObject([
      {
        domain: 'project',
        projection: 'project-gate-header-v1',
        next: { revision: '9007199254740995' },
        records: [{ id: ids.project, target: { projectId: ids.project } }],
      },
    ]);
    const [url, request] = f.request.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/project-gate/admission');
    expect(new URL(url).searchParams.get('purpose')).toBe('receipt-recovery');
    expect(request).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { Authorization: 'Bearer fixture.access.token' },
    });
  });
  it('issues distinct explicit command/recovery children without widening the read parent', async () => {
    const { f, parent } = await opened();
    const before = parent.options.access;
    const command = await f.transport.admit(parent, 'command');
    const recovery = await f.create().admit(parent, 'receipt-recovery');
    expect(command.proof().purpose).toBe('command');
    expect(recovery.proof().purpose).toBe('receipt-recovery');
    expect(parent.options.access).toBe(before);
    expect(() => command.assertParent({ ...parent })).toThrow();
    expect(() => recovery.assertParent(parent)).not.toThrow();
    expect(Object.isFrozen(command.proof().authority.readAuthority)).toBe(true);
  });
  it('rejects a copied parent and an uninstalled store', async () => {
    const { f, parent } = await opened();
    await expect(f.transport.admit({ ...parent }, 'command')).rejects.toThrow();
    expect(f.request).toHaveBeenCalledTimes(1);
    const first = projectStoreFixture(parent);
    const other = projectStoreFixture(parent);
    await parent.install(first.store);
    expect(() => parent.assertInstalled(other.store)).toThrow();
  });
  it('shares one owner with the existing lead transport aliases', async () => {
    const f = projectAuthFixture();
    const owner = getLeadAuthorityOwner(
      f.tokens,
      f.epoch.capture(),
      f.lifecycle,
    );
    let retired = false;
    const prior = {
      assertCurrent: () => {
        if (retired) throw new Error('retired');
      },
      close: () => {
        retired = true;
      },
    } as WorkspaceReadAdmission;
    owner.accept(owner.begin(), prior);
    const { parent } = await opened(f);
    expect(retired).toBe(true);
    owner.accept(owner.begin(), {
      assertCurrent: () => {},
      close: () => {},
    } as WorkspaceReadAdmission);
    expect(() => parent.assertCurrent()).toThrow();
  });
  it('cannot extend the original parent deadline through a later child observation', async () => {
    const { f, parent } = await opened();
    f.clock(181000);
    f.request.mockImplementation(async (url) => {
      const value = f.wire(url);
      for (const grant of [value.authority, value.authority.readAuthority]) {
        grant.observedAt = '2026-12-25T10:03:00.000Z';
        grant.expiresAt = '2026-12-25T10:08:00.000Z';
      }
      return Response.json(value);
    });
    const child = await f.transport.admit(parent, 'command');
    expect(child.proof().authority.expiresAt).toBe('2026-12-25T10:08:00.000Z');
    f.clock(301001);
    expect(() => child.proof()).toThrow();
    expect(() => parent.assertCurrent()).toThrow();
    await expect(f.create().admit(parent, 'command')).rejects.toThrow();
    expect(f.request).toHaveBeenCalledTimes(2);
  });
  it('consumes provider and HTTP delay before accepting the first parent', async () => {
    const f = projectAuthFixture();
    f.request.mockImplementation(async (url) => {
      const value = f.wire(url);
      value.authority.expiresAt = '2026-12-25T10:00:05.000Z';
      value.authority.readAuthority.expiresAt = value.authority.expiresAt;
      f.clock(7000);
      return Response.json(value);
    });
    await expect(f.transport.load(ids.project)).rejects.toThrow();
  });
  it.each(['older observation', 'shorter deadline'])(
    'retires the exact parent when a fresh child reports %s',
    async (change) => {
      const { f, parent } = await opened();
      const installed = projectStoreFixture(parent);
      await parent.install(installed.store);
      f.request.mockImplementation(async (url) => {
        const value = f.wire(url);
        for (const grant of [value.authority, value.authority.readAuthority]) {
          grant.observedAt =
            change === 'older observation'
              ? '2026-12-25T09:59:59.000Z'
              : '2026-12-25T10:00:01.000Z';
          grant.expiresAt =
            change === 'older observation'
              ? '2026-12-25T10:04:59.000Z'
              : '2026-12-25T10:01:00.000Z';
        }
        return Response.json(value);
      });
      await expect(f.transport.admit(parent, 'command')).rejects.toThrow();
      expect(() => parent.assertCurrent()).toThrow();
      expect(() => parent.assertInstalled(installed.store)).toThrow();
    },
  );
  it.each(['authorization', 'enrollment', 'target'] as const)(
    'retires the parent when a fresh child changes %s identity',
    async (change) => {
      const { f, parent } = await opened();
      f.request.mockImplementation(async (url) => {
        const value = f.wire(url);
        const read = value.authority.readAuthority;
        if (change === 'authorization')
          read.epochs.authorization = 'e'.repeat(64);
        if (change === 'enrollment') {
          read.epochs.staging = ids.other;
          read.enrollment.generation = ids.other;
        }
        if (change === 'target') {
          read.target.projectIncarnation = ids.other;
          value.authority.target.projectIncarnation = ids.other;
          value.snapshot.cursor.generation = ids.other;
        }
        return Response.json(value);
      });
      await expect(f.transport.admit(parent, 'command')).rejects.toThrow();
      expect(() => parent.assertCurrent()).toThrow();
    },
  );
  it('permanently closes the replaced child even when the same authority is issued again', async () => {
    const { f, parent } = await opened();
    const old = await f.transport.admit(parent, 'command');
    const next = await f.transport.admit(parent, 'command');
    expect(() => old.proof()).toThrow();
    expect(() => next.proof()).not.toThrow();
    const recovery = await f.transport.admit(parent, 'receipt-recovery');
    expect(() => next.proof()).not.toThrow();
    parent.close();
    expect(() => recovery.proof()).toThrow();
  });
  it('rejects a reentrant replacement while retaining the newer child', async () => {
    const { f, parent } = await opened();
    const old = await f.transport.admit(parent, 'command');
    let nested: ReturnType<typeof f.transport.admit> | undefined;
    old.subscribeRetirement(() => {
      nested = f.transport.admit(parent, 'command');
    });
    await expect(f.transport.admit(parent, 'command')).rejects.toThrow();
    const winner = await nested!;
    expect(() => winner.proof()).not.toThrow();
    expect(() => old.proof()).toThrow();
  });
  it('aborts token work across background/resume without clock movement', async () => {
    const { f, parent } = await opened();
    const token = deferred<string>();
    f.getAccessToken.mockImplementation(() => token.promise);
    const pending = f.transport.admit(parent, 'command');
    f.transition(false);
    f.transition(true);
    await expect(pending).rejects.toThrow();
    token.resolve('fixture.access.token');
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(() => parent.assertCurrent()).toThrow();
  });
  it('rejects a late old-account network result after switching away and back', async () => {
    const { f, parent } = await opened();
    const response = deferred<Response>();
    f.request.mockImplementation(() => response.promise);
    const pending = f.transport.admit(parent, 'command');
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(2));
    f.epoch.set(ids.other, ids.organization);
    f.epoch.set(ids.user, ids.organization);
    response.resolve(Response.json(f.wire(f.request.mock.calls[1]![0])));
    await expect(pending).rejects.toThrow();
    expect(() => parent.assertCurrent()).toThrow();
  });
  it.each([200, 403])(
    'an old bootstrap response (%s) cannot replace or retire the newer parent',
    async (status) => {
      const f = projectAuthFixture();
      const first = deferred<Response>();
      f.request.mockImplementationOnce(() => first.promise);
      const older = f.transport.load(ids.project);
      await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
      const newer = await f.transport.load(ids.other);
      handles.push(newer);
      first.resolve(
        status === 200
          ? Response.json(f.wire(f.request.mock.calls[0]![0]))
          : new Response('{}', { status }),
      );
      await expect(older).rejects.toThrow();
      expect(newer.projectId).toBe(ids.other);
      expect(() => newer.assertCurrent()).not.toThrow();
    },
  );
  it('rejects replayed request IDs across transport instances for the same parent', async () => {
    const { f, parent } = await opened();
    f.requestId.mockReturnValue(f.requestId.mock.results[0]!.value);
    await expect(
      f.create().admit(parent, 'receipt-recovery'),
    ).rejects.toThrow();
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it('rejects mismatched request correlation without installing a parent', async () => {
    const f = projectAuthFixture();
    f.request.mockImplementation(async (url) => {
      const value = f.wire(url);
      value.requestId = ids.other;
      return Response.json(value);
    });
    await expect(f.transport.load(ids.project)).rejects.toThrow();
  });
  it('retains retirement observation through the public return microtask', async () => {
    const f = projectAuthFixture();
    const runtime = f.transport as unknown as {
      exchange(...arguments_: unknown[]): Promise<unknown>;
    };
    const original = runtime.exchange.bind(runtime);
    runtime.exchange = async (...arguments_) => {
      const response = await original(...arguments_);
      queueMicrotask(() => {
        f.transition(false);
        f.transition(true);
      });
      return response;
    };
    await expect(f.transport.load(ids.project)).rejects.toThrow();
  });
});
