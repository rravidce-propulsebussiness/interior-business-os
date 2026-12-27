import assert from 'node:assert/strict';
import test from 'node:test';
import { createSqliteOutbox } from './sqlite-outbox.ts';
import { workspaceFixture } from './workspace-test-fixture.mjs';

const scope = {
  userId: '00000000-0000-0000-0000-000000000001',
  organizationId: '00000000-0000-0000-0000-000000000002',
};
const other = { ...scope, organizationId: scope.userId };
const original = {
  scope,
  id: '00000000-0000-0000-0000-000000000003',
  operation: 'cmd_create_lead',
  body: '{"name":"Synthetic fixture"}',
};
const receipt = { ...original, receipt: '{"saved":true}' };

function fixture(t) {
  const open = workspaceFixture(t, scope);
  return async (owner = scope, hooks = {}) => {
    const connection = await open(owner, hooks);
    // A synchronous Node test connection must not block the event loop waiting
    // for another connection's asynchronous test callback to release its lock.
    await connection.driver.exec('PRAGMA busy_timeout = 0');
    return {
      ...connection,
      store: createSqliteOutbox(connection.driver, connection.workspace),
    };
  };
}

test('immutable original persists and duplicate enqueue is idempotent', async (t) => {
  const open = fixture(t);
  const a = await open();
  await a.store.initialize();
  const saved = await a.store.enqueue(original);
  assert.deepEqual(await a.store.enqueue(original), saved);
  await assert.rejects(a.store.enqueue({ ...original, body: '{}' }));
  await a.close();
  const b = await open();
  await b.store.initialize();
  assert.deepEqual(await b.store.get(original.id), saved);
});

test('different users and organizations cannot read or modify the original', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  const b = (await open(other)).store;
  const c = (await open({ ...scope, userId: scope.organizationId })).store;
  await a.initialize();
  await a.enqueue(original);
  for (const store of [b, c]) {
    assert.equal(await store.get(original.id), null);
    assert.equal(await store.next(100), null);
    await assert.rejects(store.enqueue(original));
    await assert.rejects(store.claim(original.id, 100));
    await assert.rejects(store.confirm(receipt));
  }
  await b.enqueue({ ...original, scope: other });
  assert.equal(
    (await b.get(original.id)).scope.organizationId,
    other.organizationId,
  );
  assert.equal(
    (await a.get(original.id)).scope.organizationId,
    scope.organizationId,
  );
});

test('two separate SQLite connections cannot claim the same entry', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  const b = (await open()).store;
  await a.initialize();
  await a.enqueue(original);
  const results = await Promise.allSettled([
    a.claim(original.id, 100),
    b.claim(original.id, 100),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await a.get(original.id)).attempts, 1);
  assert.equal(await b.next(100), null);
});

test('reopen after dispatch retains unknown result and exact receipt recovery', async (t) => {
  const open = fixture(t);
  const a = await open();
  await a.store.initialize();
  await a.store.enqueue(original);
  const sent = await a.store.claim(original.id, 100);
  await a.close();
  const b = await open();
  assert.equal((await b.store.get(original.id)).state, 'sending');
  await b.store.hold(original.id, sent.attempts);
  assert.equal(await b.store.next(500_000), null);
  await assert.rejects(b.store.cancel(original.id));
  await assert.rejects(b.store.confirm({ ...receipt, body: '{}' }));
  await b.store.confirm(receipt);
  await b.close();
  const c = (await open()).store;
  assert.equal((await c.get(original.id)).receipt, receipt.receipt);
  assert.equal((await c.confirm(receipt)).state, 'confirmed');
});

test('late retry or hold from a previous attempt cannot change a new dispatch', async (t) => {
  const store = (await fixture(t)()).store;
  await store.initialize();
  await store.enqueue(original);
  const first = await store.claim(original.id, 100);
  const retry = await store.retryProvenUncommitted(
    original.id,
    first.attempts,
    200,
  );
  assert.equal(await store.next(retry.nextAttemptAt - 1), null);
  assert.equal((await store.next(retry.nextAttemptAt)).id, original.id);
  const second = await store.claim(original.id, retry.nextAttemptAt);
  assert.equal(second.attempts, 2);
  await assert.rejects(store.hold(original.id, first.attempts));
  await assert.rejects(
    store.retryProvenUncommitted(original.id, first.attempts, 300),
  );
  assert.equal((await store.get(original.id)).state, 'sending');
});

test('cancellation races with dispatch without overwriting the winner', async (t) => {
  const open = fixture(t);
  const a = (await open()).store;
  const b = (await open()).store;
  await a.initialize();
  await a.enqueue(original);
  const results = await Promise.allSettled([
    a.cancel(original.id),
    b.claim(original.id, 100),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(
    ['sending', 'cancelled'].includes((await a.get(original.id)).state),
  );
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const transitions = [
  {
    name: 'enqueue',
    prepare: async () => {},
    change: (store) => store.enqueue(original),
  },
  {
    name: 'claim',
    prepare: (store) => store.enqueue(original),
    change: (store) => store.claim(original.id, 100),
  },
  {
    name: 'cancel',
    prepare: (store) => store.enqueue(original),
    change: (store) => store.cancel(original.id),
  },
  ...[
    ['hold', (store) => store.hold(original.id, 1)],
    ['retry', (store) => store.retryProvenUncommitted(original.id, 1, 200)],
    ['confirm', (store) => store.confirm(receipt)],
  ].map(([name, change]) => ({
    name,
    async prepare(store) {
      await store.enqueue(original);
      await store.claim(original.id, 100);
    },
    change,
  })),
];

for (const transition of transitions) {
  test(`${transition.name} rolls back when the workspace retires after SQL changes the row`, async (t) => {
    const open = fixture(t);
    const changed = deferred();
    const resume = deferred();
    let armed = false;
    const current = await open(scope, {
      async afterGet(sql) {
        if (armed && /^(INSERT INTO|UPDATE) v3_outbox/.test(sql)) {
          changed.resolve();
          await resume.promise;
        }
      },
    });
    await current.store.initialize();
    await transition.prepare(current.store);
    const before = await current.store.get(original.id);
    armed = true;
    const pending = transition.change(current.store);
    const rejected = assert.rejects(pending, /retired/);
    await changed.promise;
    const closing = current.workspace.close();
    resume.resolve();
    await rejected;
    await closing;
    assert.equal(current.store.isActive(), false);
    await assert.rejects(current.store.get(original.id), /retired/);
    await assert.rejects(current.store.enqueue(original), /retired/);
    const reopened = await open();
    assert.deepEqual(await reopened.store.get(original.id), before);
  });
}

test('schema initialization rolls back if its workspace owner retires before commit', async (t) => {
  const open = fixture(t);
  const changed = deferred();
  const resume = deferred();
  const current = await open(scope, {
    async afterExec(sql) {
      if (sql.includes('CREATE TABLE IF NOT EXISTS v3_outbox')) {
        changed.resolve();
        await resume.promise;
      }
    },
  });
  const pending = current.store.initialize();
  const rejected = assert.rejects(pending, /retired/);
  await changed.promise;
  const closing = current.workspace.close();
  resume.resolve();
  await rejected;
  await closing;
  const reopened = await open();
  assert.equal(
    reopened.raw
      .prepare("SELECT name FROM sqlite_master WHERE name = 'v3_outbox'")
      .get(),
    undefined,
  );
  await reopened.store.initialize();
  assert.equal(await reopened.store.get(original.id), null);
});

test('a mutation queued behind a workspace transaction cannot start after retirement', async (t) => {
  const current = await fixture(t)();
  await current.store.initialize();
  await current.store.enqueue(original);
  const started = deferred();
  const resume = deferred();
  const blocker = current.driver.transaction(async () => {
    started.resolve();
    await resume.promise;
  });
  await started.promise;
  const pending = current.store.claim(original.id, 100);
  const rejected = assert.rejects(pending, /retired/);
  const closing = current.workspace.close();
  resume.resolve();
  await blocker;
  await rejected;
  await closing;
});

test('queued enqueue and confirmation retain copies of the exact caller envelopes', async (t) => {
  const { store, driver } = await fixture(t)();
  await store.initialize();
  async function pause(work, mutate) {
    const started = deferred();
    const resume = deferred();
    const blocker = driver.transaction(async () => {
      started.resolve();
      await resume.promise;
    });
    await started.promise;
    const pending = work();
    mutate();
    resume.resolve();
    await blocker;
    return pending;
  }
  const mutable = { ...original, scope: { ...scope } };
  await pause(
    () => store.enqueue(mutable),
    () => {
      mutable.scope.organizationId = other.organizationId;
      mutable.body = '{}';
    },
  );
  assert.equal((await store.get(original.id)).body, original.body);
  await store.claim(original.id, 100);
  const mutableReceipt = { ...receipt, scope: { ...scope } };
  await pause(
    () => store.confirm(mutableReceipt),
    () => {
      mutableReceipt.scope.userId = scope.organizationId;
      mutableReceipt.body = '{}';
      mutableReceipt.receipt = 'changed';
    },
  );
  const confirmed = await store.get(original.id);
  assert.equal(confirmed.body, original.body);
  assert.equal(confirmed.receipt, receipt.receipt);
  assert.deepEqual(confirmed.scope, scope);
});
