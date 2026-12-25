import { expect, it, vi } from 'vitest';
import { createSqliteOutbox } from '../data/sqlite-outbox.ts';
import { createSyncWorker } from '../data/sync-worker.ts';
import { openTestWorkspace } from '../data/workspace-test-fixture.mjs';
import { ProjectGateTransport } from './project-gate-transport.ts';
import { SessionEpoch } from './session-epoch.ts';

it('the existing durable outbox holds uncertain gate commit, then recovers through receipt reads only', async () => {
  const scope = {
    userId: '11111111-1111-4111-8111-111111111111',
    organizationId: '22222222-2222-4222-8222-222222222222',
  };
  const id = '44444444-4444-4444-8444-444444444444';
  const projectId = '55555555-5555-4555-8555-555555555555';
  const entryId = '66666666-6666-4666-8666-666666666666';
  const command = {
    scope,
    id,
    operation: 'gate_add',
    body: JSON.stringify({
      operation: 'gate_add',
      projectId,
      target: {},
      values: {
        kind: 'labour',
        description: 'Raw gate entry  ',
        notes: 'Retain 🧱\n  ',
      },
    }),
  };
  const connection = await openTestWorkspace(':memory:', {
    scope,
    access: { kind: 'fixture' },
  });
  try {
    const store = createSqliteOutbox(connection.driver, connection.workspace);
    await store.initialize();
    await store.enqueue(command);
    const epoch = new SessionEpoch();
    epoch.set(scope.userId, scope.organizationId);
    const owner = epoch.capture();
    const configuration = {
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
    const fetcher = vi.fn(async (_url, init) => {
      const { original } = JSON.parse(init.body);
      return Response.json({
        version: 1,
        outcome: 'confirmed',
        original,
        receipt: {
          ok: true,
          operation: 'gate_add',
          projectId,
          entryId,
          submissionId: original.id,
        },
      });
    });
    fetcher.mockRejectedValueOnce(new Error('lost acknowledgement'));
    const transport = new ProjectGateTransport(
      configuration,
      { scope: epoch, getAccessToken: async () => 'fixture.access.token' },
      { isForeground: () => true, subscribe: () => () => {} },
      fetcher,
    );
    const worker = createSyncWorker(store, transport, {
      active: () => epoch.isCurrent(owner),
      enabled: () => true,
      online: () => true,
      maySend: () => true,
      mayReadReceipt: () => true,
      now: () => 100,
    });
    expect(await worker.drainOne()).toBe('unknown');
    expect((await store.get(id)).state).toBe('unknown');
    expect(await worker.drainOne()).toBe('idle');
    expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockImplementationOnce(async (_url, init) =>
      Response.json({
        version: 1,
        outcome: 'unknown',
        original: JSON.parse(init.body).original,
        receipt: null,
      }),
    );
    expect(await worker.recover(id)).toBe('unknown');
    expect((await store.get(id)).state).toBe('unknown');
    expect(await worker.recover(id)).toBe('confirmed');
    expect((await store.get(id)).body).toBe(command.body);
    expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/universal/project-gate/commit',
      '/api/universal/project-gate/receipt',
      '/api/universal/project-gate/receipt',
    ]);
  } finally {
    await connection.close();
  }
});
