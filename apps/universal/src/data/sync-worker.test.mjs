import assert from 'node:assert/strict';
import test from 'node:test';
import { createSqliteOutbox } from './sqlite-outbox.ts';
import { createSyncWorker } from './sync-worker.ts';
import { workspaceFixture } from './workspace-test-fixture.mjs';

const scope = {
  userId: '00000000-0000-0000-0000-000000000001',
  organizationId: '00000000-0000-0000-0000-000000000002',
};
const command = {
  scope,
  id: '00000000-0000-0000-0000-000000000003',
  operation: 'cmd_create_lead',
  body: '{"name":"Synthetic fixture"}',
};
const receipt = { ...command, receipt: '{"saved":true}' };

async function fixture(t, hooks = {}) {
  const open = workspaceFixture(t, scope, hooks);
  const connection = await open();
  const store = createSqliteOutbox(connection.driver, connection.workspace);
  await store.initialize();
  await store.enqueue(command);
  const state = {
    active: true,
    enabled: true,
    online: true,
    send: true,
    read: true,
    now: 100,
  };
  const policy = {
    active: () => state.active,
    enabled: () => state.enabled,
    online: () => state.online,
    maySend: () => state.send,
    mayReadReceipt: () => state.read,
    now: () => state.now,
  };
  const calls = { send: 0, lookup: 0 };
  const transport = {
    async send() {
      calls.send++;
      return { kind: 'confirmed', receipt };
    },
    async lookup() {
      calls.lookup++;
      return receipt;
    },
  };
  return {
    ...connection,
    open,
    store,
    state,
    policy,
    transport,
    calls,
    worker: createSyncWorker(store, transport, policy),
  };
}

test('sync off, offline, retired scope and revoked write access cause no network request', async (t) => {
  const f = await fixture(t);
  for (const key of ['enabled', 'online', 'active', 'send']) {
    f.state[key] = false;
    assert.equal(await f.worker.drainOne(), 'blocked');
    f.state[key] = true;
  }
  assert.equal(f.calls.send, 0);
  assert.equal((await f.store.get(command.id)).state, 'queued');
  assert.equal(await f.worker.drainOne(), 'confirmed');
  assert.equal(f.calls.send, 1);
  assert.equal(await f.worker.drainOne(), 'idle');
});

test('an uncertain transport failure is held, never automatically replayed', async (t) => {
  const f = await fixture(t);
  f.transport.send = async () => {
    f.calls.send++;
    throw Error('lost response');
  };
  assert.equal(await f.worker.drainOne(), 'unknown');
  assert.equal((await f.store.get(command.id)).state, 'unknown');
  assert.equal(await f.worker.drainOne(), 'idle');
  assert.equal(f.calls.send, 1);
  f.transport.lookup = async () => null;
  assert.equal(await f.worker.recover(command.id), 'unknown');
  f.transport.lookup = async () => receipt;
  assert.equal(await f.worker.recover(command.id), 'confirmed');
});

test('only trusted non-commit outcome schedules bounded retry', async (t) => {
  const f = await fixture(t);
  f.transport.send = async () => {
    f.calls.send++;
    return { kind: 'proven-uncommitted' };
  };
  assert.equal(await f.worker.drainOne(), 'retry-scheduled');
  const saved = await f.store.get(command.id);
  assert.equal(saved.state, 'queued');
  assert.equal(await f.worker.drainOne(), 'idle');
  f.state.now = saved.nextAttemptAt;
  assert.equal(await f.worker.drainOne(), 'retry-scheduled');
  assert.equal(f.calls.send, 2);
});

test('a forged or wrong-original receipt cannot confirm another command', async (t) => {
  const f = await fixture(t);
  const other = { ...command, id: '00000000-0000-0000-0000-000000000004' };
  await f.store.enqueue(other);
  await f.store.claim(other.id, 100);
  f.transport.send = async () => ({
    kind: 'confirmed',
    receipt: { ...other, receipt: 'wrong' },
  });
  assert.equal(await f.worker.drainOne(), 'unknown');
  assert.equal((await f.store.get(command.id)).state, 'unknown');
  assert.equal((await f.store.get(other.id)).state, 'sending');
  f.transport.lookup = async () => ({ ...receipt, body: '{}' });
  assert.equal(await f.worker.recover(command.id), 'unknown');
});

test('account switch during transport cannot persist a late response', async (t) => {
  const f = await fixture(t);
  f.transport.send = async () => {
    f.state.active = false;
    return { kind: 'confirmed', receipt };
  };
  assert.equal(await f.worker.drainOne(), 'blocked');
  assert.equal((await f.store.get(command.id)).state, 'sending');
  assert.equal(await f.worker.recover(command.id), 'blocked');
  f.state.active = true;
  assert.equal(await f.worker.recover(command.id), 'confirmed');
});

test('receipt recovery requires independent read authority and never sends a mutation', async (t) => {
  const f = await fixture(t);
  await f.store.claim(command.id, 100);
  f.state.read = false;
  assert.equal(await f.worker.recover(command.id), 'blocked');
  assert.equal(f.calls.lookup, 0);
  f.state.read = true;
  f.state.send = false;
  assert.equal(await f.worker.recover(command.id), 'confirmed');
  assert.equal(f.calls.send, 0);
  assert.equal(f.calls.lookup, 1);
});

test('overlapping worker ticks do not send twice', async (t) => {
  const f = await fixture(t);
  const outcomes = await Promise.all([
    f.worker.drainOne(),
    f.worker.drainOne(),
  ]);
  assert.ok(outcomes.includes('busy'));
  assert.ok(outcomes.includes('confirmed'));
  assert.equal(f.calls.send, 1);
});

test('permission loss after claim prevents delivery', async (t) => {
  const f = await fixture(t);
  const claim = f.store.claim;
  f.store.claim = async (...args) => {
    const entry = await claim(...args);
    f.state.send = false;
    return entry;
  };
  assert.equal(await f.worker.drainOne(), 'unknown');
  assert.equal(f.calls.send, 0);
  assert.equal((await f.store.get(command.id)).state, 'unknown');
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

for (const scenario of [
  {
    name: 'delivery confirmation',
    target: 'confirmed',
    expected: 'sending',
    send: 1,
    lookup: 0,
  },
  {
    name: 'receipt recovery',
    target: 'confirmed',
    expected: 'unknown',
    send: 0,
    lookup: 1,
    recover: true,
  },
  {
    name: 'uncertain hold',
    target: 'unknown',
    expected: 'sending',
    send: 1,
    lookup: 0,
    outcome: { kind: 'unknown' },
  },
  {
    name: 'proven non-commit retry',
    target: 'queued',
    expected: 'sending',
    send: 1,
    lookup: 0,
    outcome: { kind: 'proven-uncommitted' },
  },
  {
    name: 'dispatch claim',
    target: 'sending',
    expected: 'queued',
    send: 0,
    lookup: 0,
  },
]) {
  test(`${scenario.name} rolls back when its captured epoch retires during SQL`, async (t) => {
    const changed = deferred();
    const resume = deferred();
    let armed = false;
    const f = await fixture(t, {
      async afterGet(sql, params) {
        if (
          armed &&
          sql.startsWith('UPDATE v3_outbox') &&
          params[0] === scenario.target
        ) {
          changed.resolve();
          await resume.promise;
        }
      },
    });
    if (scenario.recover) {
      await f.store.claim(command.id, 100);
      await f.store.hold(command.id, 1);
    }
    if (scenario.outcome) {
      f.transport.send = async () => {
        f.calls.send++;
        return scenario.outcome;
      };
    }
    armed = true;
    const pending = scenario.recover
      ? f.worker.recover(command.id)
      : f.worker.drainOne();
    await changed.promise;
    f.state.active = false;
    resume.resolve();
    assert.equal(await pending, 'blocked');
    const saved = await f.store.get(command.id);
    assert.equal(saved.state, scenario.expected);
    assert.equal(saved.attempts, scenario.expected === 'queued' ? 0 : 1);
    assert.equal(saved.receipt, null);
    assert.equal(saved.body, command.body);
    assert.deepEqual(saved.scope, scope);
    assert.deepEqual(f.calls, { send: scenario.send, lookup: scenario.lookup });
    assert.equal(await f.worker.drainOne(), 'blocked');
    assert.equal(await f.worker.recover(command.id), 'blocked');
    assert.deepEqual(f.calls, { send: scenario.send, lookup: scenario.lookup });
  });
}

test('workspace retirement blocks a pending confirmation even when the worker policy remains active', async (t) => {
  const changed = deferred();
  const resume = deferred();
  const f = await fixture(t, {
    async afterGet(sql, params) {
      if (sql.startsWith('UPDATE v3_outbox') && params[0] === 'confirmed') {
        changed.resolve();
        await resume.promise;
      }
    },
  });
  const pending = f.worker.drainOne();
  await changed.promise;
  const closing = f.workspace.close();
  resume.resolve();
  assert.equal(await pending, 'blocked');
  await closing;
  assert.equal(f.state.active, true);
  assert.equal(await f.worker.recover(command.id), 'blocked');
  const reopened = await f.open();
  const outbox = createSqliteOutbox(reopened.driver, reopened.workspace);
  const saved = await outbox.get(command.id);
  assert.equal(saved.state, 'sending');
  assert.equal(saved.receipt, null);
  assert.equal(saved.body, command.body);
});

test('receipt-read permission loss during confirmation rolls back without changing the held original', async (t) => {
  const changed = deferred();
  const resume = deferred();
  const f = await fixture(t, {
    async afterGet(sql, params) {
      if (sql.startsWith('UPDATE v3_outbox') && params[0] === 'confirmed') {
        changed.resolve();
        await resume.promise;
      }
    },
  });
  await f.store.claim(command.id, 100);
  await f.store.hold(command.id, 1);
  const before = await f.store.get(command.id);
  const pending = f.worker.recover(command.id);
  await changed.promise;
  f.state.read = false;
  resume.resolve();
  assert.equal(await pending, 'blocked');
  assert.deepEqual(await f.store.get(command.id), before);
  assert.deepEqual(f.calls, { send: 0, lookup: 1 });
});

test('send permission loss during the durable claim rolls it back before transport', async (t) => {
  const changed = deferred();
  const resume = deferred();
  const f = await fixture(t, {
    async afterGet(sql, params) {
      if (sql.startsWith('UPDATE v3_outbox') && params[0] === 'sending') {
        changed.resolve();
        await resume.promise;
      }
    },
  });
  const before = await f.store.get(command.id);
  const pending = f.worker.drainOne();
  await changed.promise;
  f.state.send = false;
  resume.resolve();
  assert.equal(await pending, 'blocked');
  assert.deepEqual(await f.store.get(command.id), before);
  assert.deepEqual(f.calls, { send: 0, lookup: 0 });
});

test('retirement after COMMIT dispatch hides the late result without claiming to cancel the durable commit', async (t) => {
  const committed = deferred();
  const resume = deferred();
  let confirming = false;
  const f = await fixture(t, {
    afterGet(sql, params) {
      if (sql.startsWith('UPDATE v3_outbox') && params[0] === 'confirmed')
        confirming = true;
    },
    async afterExec(sql) {
      if (sql === 'COMMIT' && confirming) {
        confirming = false;
        committed.resolve();
        await resume.promise;
      }
    },
  });
  const pending = f.worker.drainOne();
  await committed.promise;
  const closing = f.workspace.close();
  resume.resolve();
  assert.equal(await pending, 'blocked');
  await closing;
  await assert.rejects(f.store.get(command.id), /retired/);
  const reopened = await f.open();
  const outbox = createSqliteOutbox(reopened.driver, reopened.workspace);
  const saved = await outbox.get(command.id);
  assert.equal(saved.state, 'confirmed');
  assert.equal(saved.body, command.body);
  assert.equal(saved.receipt, receipt.receipt);
  assert.deepEqual(f.calls, { send: 1, lookup: 0 });
});
