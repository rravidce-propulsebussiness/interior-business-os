import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createSqliteOutbox } from './sqlite-outbox.ts';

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
  const dir = mkdtempSync(join(tmpdir(), 'v3-outbox-'));
  const connections = new Set();
  t.after(() => {
    for (const db of connections) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return (owner = scope) => {
    const db = new DatabaseSync(join(dir, 'outbox.sqlite'));
    connections.add(db);
    const driver = {
      async exec(sql) { db.exec(sql); },
      async get(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
    };
    return {
      store: createSqliteOutbox(driver, owner),
      close() { db.close(); connections.delete(db); },
    };
  };
}

test('immutable original persists and duplicate enqueue is idempotent', async (t) => {
  const open = fixture(t);
  const a = open();
  await a.store.initialize();
  const saved = await a.store.enqueue(original);
  assert.deepEqual(await a.store.enqueue(original), saved);
  await assert.rejects(a.store.enqueue({ ...original, body: '{}' }));
  a.close();
  const b = open();
  await b.store.initialize();
  assert.deepEqual(await b.store.get(original.id), saved);
});

test('different users and organizations cannot read or modify the original', async (t) => {
  const open = fixture(t);
  const a = open().store;
  const b = open(other).store;
  const c = open({ ...scope, userId: scope.organizationId }).store;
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
  assert.equal((await b.get(original.id)).scope.organizationId, other.organizationId);
  assert.equal((await a.get(original.id)).scope.organizationId, scope.organizationId);
});

test('two separate SQLite connections cannot claim the same entry', async (t) => {
  const open = fixture(t);
  const a = open().store;
  const b = open().store;
  await a.initialize();
  await a.enqueue(original);
  const results = await Promise.allSettled([a.claim(original.id, 100), b.claim(original.id, 100)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await a.get(original.id)).attempts, 1);
  assert.equal(await b.next(100), null);
});

test('reopen after dispatch retains unknown result and exact receipt recovery', async (t) => {
  const open = fixture(t);
  const a = open();
  await a.store.initialize();
  await a.store.enqueue(original);
  const sent = await a.store.claim(original.id, 100);
  a.close();
  const b = open();
  assert.equal((await b.store.get(original.id)).state, 'sending');
  await b.store.hold(original.id, sent.attempts);
  assert.equal(await b.store.next(500_000), null);
  await assert.rejects(b.store.cancel(original.id));
  await assert.rejects(b.store.confirm({ ...receipt, body: '{}' }));
  await b.store.confirm(receipt);
  b.close();
  const c = open().store;
  assert.equal((await c.get(original.id)).receipt, receipt.receipt);
  assert.equal((await c.confirm(receipt)).state, 'confirmed');
});

test('late retry or hold from a previous attempt cannot change a new dispatch', async (t) => {
  const store = fixture(t)().store;
  await store.initialize();
  await store.enqueue(original);
  const first = await store.claim(original.id, 100);
  const retry = await store.retryProvenUncommitted(original.id, first.attempts, 200);
  assert.equal(await store.next(retry.nextAttemptAt - 1), null);
  assert.equal((await store.next(retry.nextAttemptAt)).id, original.id);
  const second = await store.claim(original.id, retry.nextAttemptAt);
  assert.equal(second.attempts, 2);
  await assert.rejects(store.hold(original.id, first.attempts));
  await assert.rejects(store.retryProvenUncommitted(original.id, first.attempts, 300));
  assert.equal((await store.get(original.id)).state, 'sending');
});

test('cancellation races with dispatch without overwriting the winner', async (t) => {
  const open = fixture(t);
  const a = open().store;
  const b = open().store;
  await a.initialize();
  await a.enqueue(original);
  const results = await Promise.allSettled([a.cancel(original.id), b.claim(original.id, 100)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(['sending', 'cancelled'].includes((await a.get(original.id)).state));
});
