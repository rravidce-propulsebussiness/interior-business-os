import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { createSqliteOutbox } from '../data/sqlite-outbox.ts';
import { createSyncWorker } from '../data/sync-worker.ts';
import { openTestWorkspace } from '../data/workspace-test-fixture.mjs';
import { ProjectSiteReportV2Transport } from './project-site-report-v2-transport.ts';
import { SessionEpoch } from './session-epoch.ts';
import { projectSiteReportV2Fixture } from '../../../../packages/core/src/universal-project-site-report-admission.test-support.ts';

it('the existing SQLite outbox retains raw report identity across reopen and recovers uncertainty only through receipts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'businessos-report-'));
  const path = join(directory, 'workspace.sqlite');
  const scope = {
    userId: '11111111-1111-4111-8111-111111111111',
    organizationId: '22222222-2222-4222-8222-222222222222',
  };
  const projectId = '33333333-3333-4333-8333-333333333333';
  const id = '44444444-4444-4444-8444-444444444444';
  const source = '55555555-5555-4555-8555-555555555555';
  const reportId = '66666666-6666-4666-8666-666666666666';
  const values = {
    report_date: '2024-02-29',
    worker_count: '  +0008\t',
    completed_work: '  Build brick wall 🧱\n',
    tomorrow_plan: '  Prepare slab shuttering  ',
    tomorrow_workers: '',
    blockers: '  Rain ',
    checks_done: 'Steel checked',
    checks_required: 'Curing check',
  };
  const body = {
    operation: 'site_report',
    projectId,
    target: { context: source },
    values,
  };
  const original = {
    scope,
    id,
    operation: 'site_report',
    body: JSON.stringify(body, null, 2),
  };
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
  let reply = 'confirmed';
  const fetcher = vi.fn(async (_url, init) => {
    const echoed = JSON.parse(init.body);
    if (reply === 'lost') throw Error('Reply lost after canonical transaction');
    if (reply === 'unknown')
      return Response.json({
        ...echoed,
        outcome: 'unknown',
        receipt: null,
      });
    return Response.json({
      ...echoed,
      outcome: 'confirmed',
      receipt: {
        ok: true,
        ...body,
        values:
          reply === 'mismatch' ? { ...values, tomorrow_workers: '0' } : values,
        submissionId: id,
        reportId,
      },
    });
  });
  const transport = () =>
    new ProjectSiteReportV2Transport(
      configuration,
      { scope: epoch, getAccessToken: async () => 'fixture.access.token' },
      { isForeground: () => true, subscribe: () => () => {} },
      (entry, action) => {
        const fixture = projectSiteReportV2Fixture(
          action === 'commit' ? 'command' : 'receipt-recovery',
        );
        return {
          origin: { ...fixture.origin, projectId },
          expected: fixture.expected,
          assertCurrent() {
            if (
              !epoch.isCurrent(owner) ||
              entry.scope.userId !== scope.userId ||
              entry.scope.organizationId !== scope.organizationId
            )
              throw new Error('Fixture report authority retired');
          },
          subscribeRetirement(listener) {
            return epoch.subscribe(() => {
              if (!epoch.isCurrent(owner)) listener();
            });
          },
        };
      },
      fetcher,
    );
  let online = true;
  let sync = true;
  const policy = {
    active: () => epoch.isCurrent(owner),
    enabled: () => sync,
    online: () => online,
    maySend: () => true,
    mayReadReceipt: () => true,
    now: () => 100,
  };
  let connection;
  try {
    connection = await openTestWorkspace(path, {
      scope,
      access: { kind: 'fixture' },
    });
    let outbox = createSqliteOutbox(connection.driver, connection.workspace);
    await outbox.initialize();
    await outbox.enqueue(original);
    let worker = createSyncWorker(outbox, transport(), policy);
    online = false;
    expect(await worker.drainOne()).toBe('blocked');
    expect((await outbox.get(id)).state).toBe('queued');
    expect(fetcher).not.toHaveBeenCalled();
    online = true;
    sync = false;
    expect(await worker.drainOne()).toBe('blocked');
    expect(fetcher).not.toHaveBeenCalled();
    sync = true;
    reply = 'lost';
    expect(await worker.drainOne()).toBe('unknown');
    expect((await outbox.get(id)).state).toBe('unknown');
    await connection.close();
    connection = await openTestWorkspace(path, {
      scope,
      access: { kind: 'fixture' },
    });
    outbox = createSqliteOutbox(connection.driver, connection.workspace);
    await outbox.initialize();
    worker = createSyncWorker(outbox, transport(), policy);
    expect((await outbox.get(id)).body).toBe(original.body);
    expect((await outbox.get(id)).attempts).toBe(1);
    expect(await worker.drainOne()).toBe('idle');
    expect(fetcher).toHaveBeenCalledTimes(1);
    for (const next of ['unknown', 'mismatch']) {
      reply = next;
      expect(await worker.recover(id)).toBe('unknown');
      expect((await outbox.get(id)).state).toBe('unknown');
    }
    reply = 'confirmed';
    expect(await worker.recover(id)).toBe('confirmed');
    expect((await outbox.get(id)).body).toBe(original.body);
    expect(JSON.parse((await outbox.get(id)).receipt).values).toEqual(values);
    expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/universal/project-site-report/v2/commit',
      '/api/universal/project-site-report/v2/receipt',
      '/api/universal/project-site-report/v2/receipt',
      '/api/universal/project-site-report/v2/receipt',
    ]);
    await connection.close();
    connection = await openTestWorkspace(path, {
      scope: {
        ...scope,
        organizationId: '77777777-7777-4777-8777-777777777777',
      },
      access: { kind: 'fixture' },
    });
    const other = createSqliteOutbox(connection.driver, connection.workspace);
    await other.initialize();
    expect(await other.get(id)).toBeNull();
  } finally {
    await connection?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
