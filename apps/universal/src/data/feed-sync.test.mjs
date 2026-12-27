import assert from 'node:assert/strict';
import test from 'node:test';
import { createFeedSynchronizer } from './feed-sync.ts';
import { createRecordStore } from './record-store.ts';
import { createSessionController } from './session-grant.ts';
import { workspaceFixture } from './workspace-test-fixture.mjs';

const scope = { userId: 'u1', organizationId: 'o1' };
const generation = '11111111-1111-1111-1111-111111111111';
const id1 = '22222222-2222-2222-2222-222222222222';
const id2 = '33333333-3333-3333-3333-333333333333';
const checkpoint = (revision) => ({ generation, revision: String(revision) });
const snapshot = (
  revision = 1,
  domain = 'lead',
  expected = null,
  name = 'Alpha',
) => ({
  scope,
  domain,
  expected,
  next: checkpoint(revision),
  records: [{ id: id1, body: JSON.stringify({ name }) }],
});
const delta = (from = 1, to = 2, domain = 'lead') => ({
  scope,
  domain,
  expected: checkpoint(from),
  next: checkpoint(to),
  upsertIds: [id2],
  deleteIds: [],
  records: [{ id: id2, body: '{"name":"Beta"}' }],
});
function policy(overrides = {}) {
  return {
    active: () => true,
    enabled: () => true,
    online: () => true,
    mayRead: () => true,
    now: () => 5000,
    retire() {},
    ...overrides,
  };
}

test('feed sync respects Sync OFF default, snapshots, deltas and permanent authority revocation', async (t) => {
  const open = workspaceFixture(t, scope);
  const { workspace } = await open();
  const store = createRecordStore(workspace);
  const controller = createSessionController(() => 2000);
  const handle = controller.activate({
    scope,
    sessionId: 's1',
    issuedAt: 1000,
    expiresAt: 100_000,
    permissions: ['lead.view'],
    version: 'a'.repeat(64),
  });
  let calls = 0;
  let response = { kind: 'snapshot', snapshot: snapshot() };
  const sync = createFeedSynchronizer(
    store,
    {
      async fetch() {
        calls++;
        return response;
      },
    },
    policy({
      active: handle.active,
      enabled: handle.syncEnabled,
      mayRead: (domain) => handle.hasPermission(domain + '.view'),
      retire: handle.retire,
    }),
  );
  assert.equal(await sync.refresh('lead'), 'blocked');
  assert.equal(calls, 0);
  handle.setSyncEnabled(true);
  assert.equal(await sync.refresh('lead'), 'snapshot');
  response = { kind: 'delta', delta: delta() };
  assert.equal(await sync.refresh('lead'), 'updated');
  assert.equal((await store.page('lead', null)).length, 2);
  assert.equal(await sync.refresh('invoice'), 'blocked');
  await workspace.saveDraft(
    'leads',
    'unfinished',
    { amount: '-', name: '' },
    null,
  );
  response = { kind: 'revoked' };
  assert.equal(await sync.refresh('lead'), 'revoked');
  assert.equal(handle.active(), false);
  assert.equal(workspace.isActive(), false);
  await assert.rejects(store.page('lead', null), /closed/);
  const priorCalls = calls;
  assert.equal(await sync.refresh('lead'), 'blocked');
  assert.equal(calls, priorCalls);
  // Fixture-only reopen inspects cleanup; a real reopen requires fresh verified authorization.
  const reopened = (await open()).workspace;
  assert.equal(await reopened.cursor('lead'), null);
  assert.deepEqual(await reopened.list('leads'), []);
  assert.equal(
    (await reopened.getDraft('leads', 'unfinished')).data.amount,
    '-',
  );
});

test('bounded retry backoff and an account retirement during fetch block late responses', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  await workspace.replaceSnapshot(snapshot());
  let active = true;
  let clock = 5000;
  let calls = 0;
  let reply = () => ({ kind: 'error', retryable: true });
  const sync = createFeedSynchronizer(
    workspace,
    {
      async fetch() {
        calls++;
        return reply();
      },
    },
    policy({
      active: () => active,
      now: () => clock,
      retire: () => {
        active = false;
      },
    }),
  );
  assert.equal(await sync.refresh('lead'), 'error');
  assert.equal(sync.nextAllowedAt('lead'), 6000);
  assert.equal(await sync.refresh('lead'), 'blocked');
  assert.equal(calls, 1);
  clock = 6000;
  reply = () => ({ kind: 'unchanged' });
  assert.equal(await sync.refresh('lead'), 'unchanged');
  reply = () => {
    active = false;
    return {
      kind: 'snapshot',
      snapshot: snapshot(5, 'lead', checkpoint(1), 'Late'),
    };
  };
  assert.equal(await sync.refresh('lead'), 'blocked');
  assert.equal((await workspace.get('leads', id1)).data.name, 'Alpha');
  assert.deepEqual(await workspace.cursor('lead'), checkpoint(1));
});

test('stale delta recovery rereads current checkpoint and overlapping refreshes return busy', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  await workspace.replaceSnapshot(snapshot());
  let release;
  let entered;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const calls = [];
  const sync = createFeedSynchronizer(
    workspace,
    {
      async fetch(domain, cursor, forceSnapshot) {
        calls.push({ domain, cursor, forceSnapshot });
        if (calls.length === 1) {
          entered();
          await waiting;
          await workspace.applyDelta(delta());
          return { kind: 'delta', delta: delta() };
        }
        assert.deepEqual(cursor, checkpoint(2));
        assert.equal(forceSnapshot, true);
        return {
          kind: 'snapshot',
          snapshot: snapshot(3, 'lead', cursor, 'Recovered'),
        };
      },
    },
    policy(),
  );
  const first = sync.refresh('lead');
  await started;
  assert.equal(await sync.refresh('lead'), 'busy');
  release();
  assert.equal(await first, 'snapshot');
  assert.equal(calls.length, 2);
  assert.equal((await workspace.get('leads', id1)).data.name, 'Recovered');
  await workspace.flush();
});

test('a response cannot write a different domain than the authorized request', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  let calls = 0;
  const sync = createFeedSynchronizer(
    workspace,
    {
      async fetch() {
        calls++;
        return { kind: 'snapshot', snapshot: snapshot(1, 'invoice') };
      },
    },
    policy({ mayRead: (domain) => domain === 'lead' }),
  );
  assert.equal(await sync.refresh('lead'), 'error');
  assert.equal(calls, 1);
  assert.equal(await workspace.cursor('lead'), null);
  assert.equal(await workspace.cursor('invoice'), null);
  assert.deepEqual(await workspace.list('invoices'), []);
});

test('a fallback snapshot must also match the requested domain', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  await workspace.replaceSnapshot(snapshot());
  let calls = 0;
  const sync = createFeedSynchronizer(
    workspace,
    {
      async fetch() {
        calls++;
        return calls === 1
          ? { kind: 'delta', delta: delta(0, 2) }
          : { kind: 'snapshot', snapshot: snapshot(1, 'invoice') };
      },
    },
    policy(),
  );
  assert.equal(await sync.refresh('lead'), 'error');
  assert.equal(calls, 2);
  assert.deepEqual(await workspace.cursor('lead'), checkpoint(1));
  assert.equal(await workspace.cursor('invoice'), null);
});

test('authority retirement inside awaited SQL prevents records and checkpoint from committing', async (t) => {
  let retireOnWrite = false;
  let active = true;
  const { workspace } = await workspaceFixture(t, scope, {
    afterRun(sql) {
      if (retireOnWrite && sql.includes('INSERT INTO v3_workspace_rows'))
        active = false;
    },
  })();
  await workspace.replaceSnapshot(snapshot());
  retireOnWrite = true;
  const sync = createFeedSynchronizer(
    workspace,
    { fetch: async () => ({ kind: 'delta', delta: delta() }) },
    policy({
      active: () => active,
      retire: () => {
        active = false;
      },
    }),
  );
  assert.equal(await sync.refresh('lead'), 'blocked');
  assert.equal(await workspace.get('leads', id2), null);
  assert.deepEqual(await workspace.cursor('lead'), checkpoint(1));
});

test('same-revision divergent snapshot is refused without fallback, while an empty initial unchanged reply is not initialization', async (t) => {
  const { workspace } = await workspaceFixture(t, scope)();
  const initial = createFeedSynchronizer(
    workspace,
    { fetch: async () => ({ kind: 'unchanged' }) },
    policy(),
  );
  assert.equal(await initial.refresh('lead'), 'error');
  await workspace.replaceSnapshot(snapshot());
  let calls = 0;
  const sync = createFeedSynchronizer(
    workspace,
    {
      async fetch() {
        calls++;
        return {
          kind: 'snapshot',
          snapshot: snapshot(
            1,
            'lead',
            checkpoint(1),
            'Forged different state',
          ),
        };
      },
    },
    policy(),
  );
  assert.equal(await sync.refresh('lead'), 'error');
  assert.equal(calls, 1);
  assert.equal((await workspace.get('leads', id1)).data.name, 'Alpha');
});

test('failed revocation cleanup still retires the store and captured authority', async (t) => {
  const { workspace, raw } = await workspaceFixture(t, scope)();
  await workspace.replaceSnapshot(snapshot());
  raw.exec(
    "CREATE TRIGGER reject_purge BEFORE DELETE ON v3_workspace_rows BEGIN SELECT RAISE(ABORT, 'disk failure'); END;",
  );
  let active = true;
  const sync = createFeedSynchronizer(
    workspace,
    { fetch: async () => ({ kind: 'revoked' }) },
    policy({
      active: () => active,
      retire: () => {
        active = false;
      },
    }),
  );
  assert.equal(await sync.refresh('lead'), 'error');
  assert.equal(active, false);
  assert.equal(workspace.isActive(), false);
  await assert.rejects(workspace.get('leads', id1), /closed/);
});
