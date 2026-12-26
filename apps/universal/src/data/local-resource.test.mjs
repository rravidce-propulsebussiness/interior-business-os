import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalResource, createSerialExecutor } from './local-resource.ts';

test('concurrent mounts share a load and navigation remount reads the same snapshot', async () => {
  let reads = 0;
  const resource = createLocalResource(async () => {
    reads++;
    return ['fixture'];
  });
  const seen = [];
  const unsubscribe = resource.subscribe(() =>
    seen.push(resource.getSnapshot().state),
  );
  const a = resource.ensure();
  const b = resource.ensure();
  assert.equal(a, b);
  await a;
  const stable = resource.getSnapshot();
  unsubscribe();
  await resource.ensure();
  assert.equal(resource.getSnapshot(), stable);
  assert.equal(reads, 1);
  assert.deepEqual(seen, ['loading', 'ready']);
});

test('failed load is explicit and retry succeeds without an unhandled rejection', async () => {
  let reads = 0;
  const resource = createLocalResource(async () => {
    if (++reads === 1) throw Error('storage unavailable');
    return [];
  });
  await resource.ensure();
  assert.deepEqual(resource.getSnapshot(), { state: 'error', value: null });
  await resource.ensure();
  assert.deepEqual(resource.getSnapshot(), { state: 'ready', value: [] });
});

test('database operations serialize and an error does not poison the queue', async () => {
  const serialize = createSerialExecutor();
  const events = [];
  let release;
  const a = serialize(async () => {
    events.push('transaction begin');
    await new Promise((resolve) => {
      release = resolve;
    });
    events.push('transaction rollback');
    throw Error('write failed');
  });
  const failure = assert.rejects(a, /write failed/);
  const b = serialize(async () => {
    events.push('read');
    return 3;
  });
  await Promise.resolve();
  assert.deepEqual(events, ['transaction begin']);
  release();
  await failure;
  assert.equal(await b, 3);
  assert.deepEqual(events, [
    'transaction begin',
    'transaction rollback',
    'read',
  ]);
});
