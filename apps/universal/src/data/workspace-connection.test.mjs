import assert from 'node:assert/strict';
import test from 'node:test';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';

test('failed rollback fences queued operations but permits a single close', async () => {
  const calls = [];
  const driver = createSerializedWorkspaceDriver(
    {
      async exec(sql) {
        calls.push(sql);
        if (sql === 'ROLLBACK') throw new Error('Storage failure');
      },
    },
    async () => calls.push('closed'),
  );
  const original = new Error('Write failed');
  const write = driver.transaction(async () => {
    throw original;
  });
  const queued = driver.exec('later');
  const close = driver.close();
  assert.equal(driver.close(), close);
  await Promise.all([
    assert.rejects(write, (error) => error === original),
    assert.rejects(queued, /reopened/),
    assert.rejects(driver.exec('late'), /closing/),
    close,
  ]);
  assert.deepEqual(calls, ['BEGIN IMMEDIATE', 'ROLLBACK', 'closed']);
});

test('successful rollback allows queued work before close', async () => {
  const calls = [];
  const driver = createSerializedWorkspaceDriver(
    { exec: async (sql) => calls.push(sql) },
    async () => calls.push('closed'),
  );
  const failed = driver.transaction(async () => {
    throw new Error('Cancelled');
  });
  const queued = driver.exec('next');
  await Promise.all([
    assert.rejects(failed, /Cancelled/),
    queued,
    driver.close(),
  ]);
  assert.deepEqual(calls, ['BEGIN IMMEDIATE', 'ROLLBACK', 'next', 'closed']);
});
