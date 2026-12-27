import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSqliteOutbox } from '../data/sqlite-outbox.ts';
import { createSyncWorker } from '../data/sync-worker.ts';
import { openTestWorkspace } from '../data/workspace-test-fixture.mjs';
import { LeadEditTransport } from './lead-edit-transport.ts';
import { SessionEpoch } from './session-epoch.ts';

// Actual SQLite transactions and the fixed HTTP adapter, with synthetic
// server responses. This is not an edit grant or a hosted/native-device test.
const scope = {
  userId: '11111111-1111-4111-8111-111111111111',
  organizationId: '22222222-2222-4222-8222-222222222222',
};
const leadId = '33333333-3333-4333-8333-333333333333';
const command = {
  scope,
  id: '44444444-4444-4444-8444-444444444444',
  operation: 'lead_edit',
  body: JSON.stringify(
    {
      leadId,
      baseVersion: 4,
      fields: {
        name: '  Raw lead  ',
        phone: '+919999999999',
        location: 'Fixture',
        notes: 'Keep 🧱\n  ',
      },
    },
    null,
    2,
  ),
};
const configuration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://fixture.supabase.co',
    projectRef: 'fixture',
    publishableKey: 'sb_publishable_fixture',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
function confirmed() {
  return {
    version: 1,
    outcome: 'confirmed',
    original: structuredClone(command),
    receipt: {
      operation: 'lead_edit',
      submissionId: command.id,
      leadId,
      baseVersion: 4,
      committedVersion: 5,
    },
  };
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const cleanup = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'lead-edit-outbox-'));
  const connections = [];
  cleanup.push(async () => {
    for (const connection of connections)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    async open({
      request = async () => Response.json(confirmed()),
      hooks = {},
    } = {}) {
      const connection = await openTestWorkspace(
        join(directory, 'workspace.sqlite'),
        {
          scope,
          access: { kind: 'fixture' },
          now: () => 1000,
        },
        hooks,
      );
      connections.push(connection);
      await connection.driver.exec('PRAGMA busy_timeout = 0');
      const store = createSqliteOutbox(connection.driver, connection.workspace);
      await store.initialize();
      const epoch = new SessionEpoch();
      epoch.set(scope.userId, scope.organizationId);
      const owner = epoch.capture();
      const network = vi.fn(request);
      const transport = new LeadEditTransport(
        configuration,
        {
          scope: epoch,
          getAccessToken: async () => 'fixture.access.token',
        },
        { isForeground: () => true, subscribe: () => () => {} },
        network,
      );
      const policy = {
        active: () => epoch.isCurrent(owner),
        enabled: () => true,
        online: () => true,
        maySend: () => true,
        mayReadReceipt: () => true,
        now: () => 1000,
      };
      return {
        ...connection,
        store,
        epoch,
        network,
        transport,
        worker: createSyncWorker(store, transport, policy),
      };
    },
  };
}

describe('fixed lead-edit adapter with the persistent SQLite outbox', () => {
  it('recovers a lost commit response after reopening, using only the exact receipt lookup', async () => {
    const f = fixture();
    const first = await f.open({
      request: async () => {
        throw Error('Response lost after server commit');
      },
    });
    await first.store.enqueue(command);
    expect(await first.worker.drainOne()).toBe('unknown');
    expect(await first.store.get(command.id)).toMatchObject({
      body: command.body,
      state: 'unknown',
      attempts: 1,
      receipt: null,
    });
    await first.close();
    const second = await f.open();
    expect(await second.worker.drainOne()).toBe('idle');
    expect(second.network).not.toHaveBeenCalled();
    expect(await second.worker.recover(command.id)).toBe('confirmed');
    expect(new URL(second.network.mock.calls[0][0]).pathname).toBe(
      '/api/universal/leads/edit/receipt',
    );
    expect(await second.store.get(command.id)).toMatchObject({
      body: command.body,
      state: 'confirmed',
      attempts: 1,
    });
    expect(first.network).toHaveBeenCalledOnce();
  });

  it('holds an absent receipt across reopening and never converts it to another commit attempt', async () => {
    const f = fixture();
    const first = await f.open();
    await first.store.enqueue(command);
    await first.store.claim(command.id, 1000);
    await first.close();
    const second = await f.open({
      request: async () =>
        Response.json({
          version: 1,
          outcome: 'unknown',
          original: structuredClone(command),
          receipt: null,
        }),
    });
    expect(await second.worker.recover(command.id)).toBe('unknown');
    expect(await second.worker.drainOne()).toBe('idle');
    expect(await second.store.get(command.id)).toMatchObject({
      body: command.body,
      state: 'sending',
      attempts: 1,
      receipt: null,
    });
    expect(
      second.network.mock.calls.map(([url]) => new URL(url).pathname),
    ).toEqual(['/api/universal/leads/edit/receipt']);
  });

  it('does not persist a late commit response after the workspace is closed', async () => {
    const f = fixture();
    const response = deferred();
    const first = await f.open({ request: () => response.promise });
    await first.store.enqueue(command);
    const pending = first.worker.drainOne();
    await vi.waitFor(() => expect(first.network).toHaveBeenCalledOnce());
    await first.close();
    response.resolve(Response.json(confirmed()));
    expect(await pending).toBe('blocked');
    const second = await f.open();
    expect(await second.store.get(command.id)).toMatchObject({
      state: 'sending',
      attempts: 1,
      receipt: null,
      body: command.body,
    });
    expect(await second.worker.drainOne()).toBe('idle');
    expect(await second.worker.recover(command.id)).toBe('confirmed');
    expect(
      second.network.mock.calls.map(([url]) => new URL(url).pathname),
    ).toEqual(['/api/universal/leads/edit/receipt']);
  });

  it('rolls back local confirmation when the captured session retires after SQL changes the row', async () => {
    const f = fixture();
    let current;
    let retire = false;
    current = await f.open({
      hooks: {
        afterGet(sql, params) {
          if (
            retire &&
            sql.startsWith('UPDATE v3_outbox') &&
            params[0] === 'confirmed'
          )
            current.epoch.set(scope.userId, leadId);
        },
      },
    });
    await current.store.enqueue(command);
    retire = true;
    expect(await current.worker.drainOne()).toBe('blocked');
    expect(await current.store.get(command.id)).toMatchObject({
      state: 'sending',
      attempts: 1,
      receipt: null,
      body: command.body,
    });
    await current.close();
    const next = await f.open();
    expect(await next.worker.recover(command.id)).toBe('confirmed');
    expect(
      next.network.mock.calls.map(([url]) => new URL(url).pathname),
    ).toEqual(['/api/universal/leads/edit/receipt']);
  });

  it('rejects a wrong-original response without changing the retained original or permitting cancellation', async () => {
    const f = fixture();
    const current = await f.open({
      request: async () => {
        const data = confirmed();
        data.original.body += ' ';
        return Response.json(data);
      },
    });
    await current.store.enqueue(command);
    expect(await current.worker.drainOne()).toBe('unknown');
    await expect(
      current.store.enqueue({ ...command, body: command.body + ' ' }),
    ).rejects.toThrow();
    await expect(current.store.cancel(command.id)).rejects.toThrow();
    expect(await current.store.get(command.id)).toMatchObject({
      state: 'unknown',
      attempts: 1,
      receipt: null,
      body: command.body,
    });
    current.network.mockImplementation(async () => Response.json(confirmed()));
    expect(await current.worker.recover(command.id)).toBe('confirmed');
    expect(
      current.network.mock.calls.map(([url]) => new URL(url).pathname),
    ).toEqual([
      '/api/universal/leads/edit/commit',
      '/api/universal/leads/edit/receipt',
    ]);
  });

  it('allows at most one commit across two connections and independent adapters', async () => {
    const f = fixture();
    const first = await f.open();
    const second = await f.open();
    await first.store.enqueue(command);
    const results = await Promise.allSettled([
      first.worker.drainOne(),
      second.worker.drainOne(),
    ]);
    expect(
      results.filter(
        (result) =>
          result.status === 'fulfilled' && result.value === 'confirmed',
      ),
    ).toHaveLength(1);
    expect(
      first.network.mock.calls.length + second.network.mock.calls.length,
    ).toBe(1);
    expect(await first.store.get(command.id)).toMatchObject({
      state: 'confirmed',
      attempts: 1,
      body: command.body,
    });
  });
});
