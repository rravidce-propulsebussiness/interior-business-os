import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ForegroundSubmissionScheduler,
  foregroundSubmissions,
  registerQueuedSubmission,
} from './foreground-submissions.ts';
import { claim, holdUnknown, newEntry } from './outbox.ts';

test('does not send until explicitly enabled and connected', async () => {
  const scheduler = new ForegroundSubmissionScheduler();
  const calls = [];
  scheduler.register('one', async (online) => {
    assert.equal(online(), true);
    calls.push('one');
    return 'done';
  });
  await scheduler.settle();
  assert.deepEqual(calls, []);
  scheduler.configure(true);
  await scheduler.settle();
  assert.deepEqual(calls, ['one']);
  scheduler.configure(true);
  scheduler.configure(false);
  scheduler.configure(true);
  await scheduler.settle();
  assert.deepEqual(calls, ['one']);
});

test('serializes different exact submissions, including registrations during a drain', async () => {
  const scheduler = new ForegroundSubmissionScheduler();
  const order = [];
  scheduler.register('one', async () => {
    order.push('one-start');
    scheduler.register('two', async () => {
      order.push('two');
      return 'done';
    });
    await Promise.resolve();
    order.push('one-end');
    return 'done';
  });
  scheduler.configure(true);
  await scheduler.settle();
  assert.deepEqual(order, ['one-start', 'one-end', 'two']);
});

test('a still queued or failed job is tried only once per availability epoch', async () => {
  const scheduler = new ForegroundSubmissionScheduler();
  let calls = 0;
  const deliver = async () => {
    calls++;
    if (calls === 1) throw new Error('Delivery unavailable');
    return calls === 2 ? 'queued' : 'done';
  };
  scheduler.register('one', deliver);
  scheduler.configure(true);
  await scheduler.settle();
  scheduler.register('one', deliver);
  scheduler.configure(true);
  await scheduler.settle();
  assert.equal(calls, 1);
  for (let i = 0; i < 2; i++) {
    scheduler.configure(false);
    scheduler.configure(true);
    await scheduler.settle();
  }
  assert.equal(calls, 3);
});

test('disable invalidates the in-flight connectivity capability before later jobs', async () => {
  const scheduler = new ForegroundSubmissionScheduler();
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  let live;
  const calls = [];
  scheduler.register('one', async (online) => {
    live = online;
    calls.push('one');
    await pending;
    assert.equal(online(), false);
    return 'done';
  });
  scheduler.register('two', async () => {
    calls.push('two');
    return 'done';
  });
  scheduler.configure(true);
  await Promise.resolve();
  scheduler.configure(false);
  assert.equal(live(), false);
  release();
  await scheduler.settle();
  assert.deepEqual(calls, ['one']);
  scheduler.configure(true);
  await scheduler.settle();
  assert.deepEqual(calls, ['one', 'two']);
});

test('retirement is terminal and another store never receives old work', async () => {
  const a = foregroundSubmissions({});
  const b = foregroundSubmissions({});
  let sends = 0;
  a.register('one', async () => {
    sends++;
    return 'done';
  });
  a.close();
  a.configure(true);
  b.configure(true);
  await a.settle();
  await b.settle();
  assert.equal(sends, 0);
});

test('canonical backoff is honored across reconnects and old timer callbacks are fenced', async () => {
  let now = 1000;
  const timers = new Set();
  const scheduler = new ForegroundSubmissionScheduler({
    now: () => now,
    schedule(callback, delay) {
      const timer = { callback, delay };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  });
  let calls = 0;
  scheduler.register('one', async () => {
    calls++;
    return calls === 1 ? { retryAt: 5000 } : 'done';
  });
  scheduler.configure(true);
  await scheduler.settle();
  assert.equal(calls, 1);
  const old = [...timers][0];
  assert.equal(old.delay, 4000);
  scheduler.configure(false);
  assert.equal(timers.size, 0);
  now = 2000;
  scheduler.configure(true);
  await scheduler.settle();
  assert.equal(calls, 1);
  const current = [...timers][0];
  assert.equal(current.delay, 3000);
  old.callback();
  assert.equal(timers.has(current), true);
  assert.equal(calls, 1);
  timers.delete(current);
  now = 5000;
  current.callback();
  await scheduler.settle();
  assert.equal(calls, 2);
  assert.equal(timers.size, 0);
});

test('temporary busy retries are bounded by the clock and disabled when retired', async () => {
  let now = 1000;
  const timers = new Set();
  const scheduler = new ForegroundSubmissionScheduler({
    now: () => now,
    schedule(callback, delay) {
      const timer = { callback, delay };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  });
  let calls = 0;
  scheduler.register('one', async () => {
    calls++;
    return { retryAt: now };
  });
  scheduler.configure(true);
  await scheduler.settle();
  assert.equal(calls, 1);
  const timer = [...timers][0];
  assert.equal(timer.delay, 250);
  scheduler.close();
  now += 1000;
  timer.callback();
  await scheduler.settle();
  assert.equal(calls, 1);
  assert.equal(timers.size, 0);
});

test('re-registering an in-flight original preserves its canonical retry deadline', async () => {
  let now = 1000;
  const timers = new Set();
  const scheduler = new ForegroundSubmissionScheduler({
    now: () => now,
    schedule(callback, delay) {
      const timer = { callback, delay };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  });
  let resolve;
  const pending = new Promise((done) => {
    resolve = done;
  });
  const calls = [];
  scheduler.register('one', async () => {
    calls.push('original');
    return pending;
  });
  scheduler.configure(true);
  await Promise.resolve();
  scheduler.register('one', async () => {
    calls.push('replacement');
    return 'done';
  });
  resolve({ retryAt: 5000 });
  await scheduler.settle();
  assert.deepEqual(calls, ['original']);
  assert.equal(timers.size, 1);
  assert.equal([...timers][0].delay, 4000);
  scheduler.configure(false);
  now = 2000;
  scheduler.configure(true);
  await scheduler.settle();
  assert.deepEqual(calls, ['original']);
  const timer = [...timers][0];
  assert.equal(timer.delay, 3000);
  now = 5000;
  timers.delete(timer);
  timer.callback();
  await scheduler.settle();
  assert.deepEqual(calls, ['original', 'replacement']);
  assert.equal(timers.size, 0);
  scheduler.close();
});

test('a retired callback cannot delete a replacement registration', async () => {
  const scheduler = new ForegroundSubmissionScheduler();
  let resolve;
  const pending = new Promise((done) => {
    resolve = done;
  });
  const calls = [];
  scheduler.register('one', async () => {
    calls.push('original');
    return pending;
  });
  scheduler.configure(true);
  await Promise.resolve();
  scheduler.register('one', async () => {
    calls.push('replacement');
    return 'done';
  });
  resolve('done');
  await scheduler.settle();
  assert.deepEqual(calls, ['original']);
  scheduler.configure(false);
  scheduler.configure(true);
  await scheduler.settle();
  assert.deepEqual(calls, ['original', 'replacement']);
  scheduler.close();
});

function queuedRegistration(overrides = {}) {
  const original = {
    scope: {
      userId: '00000000-0000-0000-0000-000000000001',
      organizationId: '00000000-0000-0000-0000-000000000002',
    },
    id: '00000000-0000-0000-0000-000000000003',
    operation: 'site_report',
    body: '{"fixture":true}',
  };
  const store = {};
  const scheduler = foregroundSubmissions(store);
  let registered;
  const register = scheduler.register;
  scheduler.register = (id, deliver) => {
    assert.equal(id, original.id);
    registered = deliver;
  };
  registerQueuedSubmission(store, original, {
    current: () => true,
    busy: () => false,
    now: Date.now,
    getEntry: async () => newEntry(original),
    deliver: async () => ({ id: original.id, state: 'confirmed' }),
    ...overrides,
  });
  scheduler.register = register;
  return { original, run: () => registered(() => true) };
}

test('a worker acquired during the exact row read defers without dispatch and remains eligible', async () => {
  let busy = false;
  let sends = 0;
  let firstRead = true;
  const f = queuedRegistration({
    busy: () => busy,
    async getEntry() {
      await Promise.resolve();
      if (firstRead) {
        firstRead = false;
        busy = true;
      }
      return newEntry(f.original);
    },
    async deliver() {
      sends++;
      return { id: f.original.id, state: 'confirmed' };
    },
  });
  const before = Date.now();
  const deferred = await f.run();
  assert.equal(sends, 0);
  assert.ok(deferred.retryAt >= before + 1000);
  assert.ok(deferred.retryAt <= Date.now() + 1000);
  busy = false;
  assert.equal(await f.run(), 'done');
  assert.equal(sends, 1);
});

test('a shared worker acquired during delivery keeps the exact queued original eligible', async () => {
  let busy = false;
  let sends = 0;
  const f = queuedRegistration({
    busy: () => busy,
    async deliver() {
      sends++;
      busy = true;
      return { id: f.original.id, state: 'queued' };
    },
  });
  const before = Date.now();
  const deferred = await f.run();
  assert.equal(sends, 1);
  assert.ok(deferred.retryAt >= before + 1000);
  assert.ok(deferred.retryAt <= Date.now() + 1000);
});

test('busy after delivery never schedules an uncertain original for automatic replay', async () => {
  let busy = false;
  let sends = 0;
  const f = queuedRegistration({
    busy: () => busy,
    async getEntry() {
      const queued = newEntry(f.original);
      return sends
        ? holdUnknown(claim(queued, f.original.scope, Date.now()))
        : queued;
    },
    async deliver() {
      sends++;
      busy = true;
      return { id: f.original.id, state: 'queued' };
    },
  });
  assert.equal(await f.run(), 'queued');
  busy = false;
  assert.equal(await f.run(), 'done');
  assert.equal(sends, 1);
});
