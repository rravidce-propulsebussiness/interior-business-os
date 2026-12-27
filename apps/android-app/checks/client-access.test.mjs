import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeClientAccess } from '../runtime/client-access.mjs';

const command = {
  projectId: 'project',
  customerId: 'customer',
  email: 'User@example.test',
  active: true,
};
const connected = async () => ({ syncConnected: true });
const owner = () => 'user:org';

test('disconnected, unavailable and changed native accounts cannot post client access', async (t) => {
  const send = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected');
  });
  for (const read of [
    async () => ({}),
    async () => ({ syncConnected: false }),
    async () => {
      throw Error('unavailable');
    },
  ]) {
    assert.equal((await changeClientAccess(command, read, owner)).ok, false);
  }
  let account = 'user:org';
  await changeClientAccess(
    command,
    async () => {
      account = 'user:another';
      return connected();
    },
    () => account,
  );
  assert.equal(send.mock.callCount(), 0);
});

test('requires a scoped matching acknowledgement for grants and revocations', async (t) => {
  const send = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/mobile/client-access');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['X-Workspace-Scope'], owner());
    const body = JSON.parse(options.body);
    assert.equal(body.email, 'user@example.test');
    assert.ok(body.requestId);
    return Response.json({ ...body, ok: true, message: 'Confirmed' });
  });
  for (const active of [true, false]) {
    assert.deepEqual(
      await changeClientAccess({ ...command, active }, connected, owner),
      { ok: true, message: 'Confirmed' },
    );
  }
  assert.equal(send.mock.callCount(), 2);
});

test('lost and unrelated responses are never retried or shown as confirmed', async (t) => {
  const results = [
    { requestId: 'another' },
    { active: false },
    { projectId: 'another' },
    { customerId: 'another' },
    { email: 'another@example.test' },
    { ok: false },
  ];
  const send = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const result = results.shift();
    if (!result) throw Error('lost reply');
    return Response.json({
      ...JSON.parse(options.body),
      ok: true,
      message: 'Confirmed',
      ...result,
    });
  });
  for (let i = 1; i <= 7; i++) {
    const outcome = await changeClientAccess(command, connected, owner);
    assert.equal(outcome.ok, false);
    assert.equal(send.mock.callCount(), i);
  }
});
