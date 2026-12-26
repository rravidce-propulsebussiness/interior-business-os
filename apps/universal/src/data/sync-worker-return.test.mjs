import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claim,
  confirm,
  holdUnknown,
  newEntry,
  retryProvenUncommitted,
  sameOriginal,
} from './outbox.ts';
import { createSyncWorker } from './sync-worker.ts';
import { WorkspaceCommandAccessError } from './workspace-command-types.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = Object.freeze({ userId: id(1), organizationId: id(2) });
const command = Object.freeze({
  scope,
  id: id(3),
  operation: 'fixture',
  body: '{"raw":"  synthetic fixture  "}',
});
const receipt = Object.freeze({ ...command, receipt: '{"fixture":true}' });

// These are worker return-boundary unit tests. Durable-state transitions use
// the real outbox primitives; SQLite and authorization have separate suites.
function fixture(scenario, retiredPart = 'epoch') {
  let saved = newEntry(command);
  if (scenario === 'recovery') saved = holdUnknown(claim(saved, scope, 100));
  const lifetime = { epoch: true, owner: true };
  const calls = { send: 0, lookup: 0 };
  let activeAtCommit = false;
  const complete = (next) => {
    activeAtCommit = lifetime.epoch && lifetime.owner;
    saved = next;
    // A scope/lifecycle notification runs after the durable store operation
    // has completed but before its awaiting worker publishes the result.
    queueMicrotask(() => {
      lifetime[retiredPart] = false;
    });
    return saved;
  };
  const store = {
    isActive: () => lifetime.owner,
    async get() {
      return saved;
    },
    async next() {
      return saved.state === 'queued' ? saved : null;
    },
    async claim(_id, at, guard) {
      guard?.();
      saved = claim(saved, scope, at);
      return saved;
    },
    async confirm(exact, guard) {
      guard?.();
      return complete(confirm(saved, exact));
    },
    async hold(_id, attempt, guard) {
      guard?.();
      assert.equal(attempt, saved.attempts);
      return complete(holdUnknown(saved));
    },
    async retryProvenUncommitted(_id, attempt, at, guard) {
      guard?.();
      assert.equal(attempt, saved.attempts);
      return complete(retryProvenUncommitted(saved, at));
    },
  };
  const transport = {
    async send() {
      calls.send++;
      return scenario === 'hold'
        ? { kind: 'unknown' }
        : scenario === 'retry'
          ? { kind: 'proven-uncommitted' }
          : { kind: 'confirmed', receipt };
    },
    async lookup() {
      calls.lookup++;
      return receipt;
    },
  };
  const worker = createSyncWorker(store, transport, {
    active: () => lifetime.epoch,
    enabled: () => true,
    online: () => true,
    maySend: () => true,
    mayReadReceipt: () => true,
    now: () => 100,
  });
  return {
    store,
    worker,
    lifetime,
    calls,
    saved: () => saved,
    activeAtCommit: () => activeAtCommit,
  };
}

for (const retiredPart of ['epoch', 'owner']) {
  for (const [scenario, durableState] of [
    ['delivery', 'confirmed'],
    ['recovery', 'confirmed'],
    ['hold', 'unknown'],
    ['retry', 'queued'],
  ]) {
    test(`${scenario} public completion is blocked when ${retiredPart} retires after the durable operation`, async () => {
      const f = fixture(scenario, retiredPart);
      const result =
        scenario === 'recovery'
          ? await f.worker.recover(command.id)
          : await f.worker.drainOne();
      assert.equal(result, 'blocked');
      assert.equal(f.activeAtCommit(), true);
      assert.equal(f.lifetime[retiredPart], false);
      assert.equal(f.saved().state, durableState);
      assert.equal(f.saved().attempts, 1);
      assert.equal(sameOriginal(f.saved(), command), true);
      assert.equal(
        f.saved().receipt,
        durableState === 'confirmed' ? receipt.receipt : null,
      );
      const calls = { ...f.calls };
      assert.deepEqual(calls, {
        send: scenario === 'recovery' ? 0 : 1,
        lookup: scenario === 'recovery' ? 1 : 0,
      });
      assert.equal(await f.worker.drainOne(), 'blocked');
      assert.equal(await f.worker.recover(command.id), 'blocked');
      assert.deepEqual(f.calls, calls);
    });
  }
}

test('current command-authority denial returns blocked without dispatch or changing the original', async () => {
  const f = fixture('delivery');
  const before = f.saved();
  f.store.next = async () => {
    throw new WorkspaceCommandAccessError();
  };
  assert.equal(await f.worker.drainOne(), 'blocked');
  assert.deepEqual(f.saved(), before);
  assert.deepEqual(f.calls, { send: 0, lookup: 0 });
});

test('unexpected storage failures remain errors while the worker owner is current', async () => {
  const f = fixture('delivery');
  f.store.next = async () => {
    throw new Error('Synthetic storage read failure');
  };
  await assert.rejects(
    () => f.worker.drainOne(),
    /Synthetic storage read failure/,
  );
  assert.deepEqual(f.calls, { send: 0, lookup: 0 });
});
