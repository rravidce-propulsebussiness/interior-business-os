import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createSqliteOutbox } from './sqlite-outbox.ts';
import { createSyncWorker } from './sync-worker.ts';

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

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = createSqliteOutbox({
    async exec(sql) { db.exec(sql); },
    async get(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
  }, scope);
  await store.initialize();
  await store.enqueue(command);
  const state = { active: true, enabled: true, online: true, send: true, read: true, now: 100 };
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
    async send() { calls.send++; return { kind: 'confirmed', receipt }; },
    async lookup() { calls.lookup++; return receipt; },
  };
  return { store, state, policy, transport, calls, worker: createSyncWorker(store, transport, policy) };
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
  f.transport.send = async () => { f.calls.send++; throw Error('lost response'); };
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
  f.transport.send = async () => { f.calls.send++; return { kind: 'proven-uncommitted' }; };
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
  f.transport.send = async () => ({ kind: 'confirmed', receipt: { ...other, receipt: 'wrong' } });
  assert.equal(await f.worker.drainOne(), 'unknown');
  assert.equal((await f.store.get(command.id)).state, 'unknown');
  assert.equal((await f.store.get(other.id)).state, 'sending');
  f.transport.lookup = async () => ({ ...receipt, body: '{}' });
  assert.equal(await f.worker.recover(command.id), 'unknown');
});

test('account switch during transport cannot persist a late response', async (t) => {
  const f = await fixture(t);
  f.transport.send = async () => { f.state.active = false; return { kind: 'confirmed', receipt }; };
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
  const outcomes = await Promise.all([f.worker.drainOne(), f.worker.drainOne()]);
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
