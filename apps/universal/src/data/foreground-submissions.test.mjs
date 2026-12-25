import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ForegroundSubmissionScheduler,
  foregroundSubmissions,
} from './foreground-submissions.ts';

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
