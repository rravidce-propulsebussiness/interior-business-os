import test from 'node:test';
import assert from 'node:assert/strict';
import { remaining, watchAccess } from '../runtime/lease.mjs';

test('offline grants never slide or extend legacy authorizations', () => {
  const day = 86400000;
  const verified = 1000000000;
  const grant = { verified, expires: verified + 7 * day };
  for (const elapsed of [day, 2 * day, 7 * day - 1])
    assert.equal(remaining(grant, verified + elapsed), 7 * day - elapsed);
  for (const elapsed of [-1, 7 * day, 8 * day])
    assert.equal(remaining(grant, verified + elapsed), 0);
  assert.equal(remaining({ verified }, verified + day), 0);
  for (const invalid of [null, {}, { verified, expires: grant.expires + 1 }])
    assert.equal(remaining(invalid, verified), 0);
});

test('sensitive grants expire at 24 hours and malformed timestamps fail closed', () => {
  const verified = 1000000000;
  const day = 86400000;
  for (const grant of [{ verified }, { verified, expires: verified + day }]) {
    assert.equal(remaining(grant, verified + day - 1), 1);
    for (const elapsed of [day, 2 * day, 7 * day])
      assert.equal(remaining(grant, verified + elapsed), 0);
    assert.equal(remaining(grant, NaN), 0);
  }
  assert.equal(remaining({ verified, expires: null }, verified), 0);
});

test('a clock rollback cannot extend a mounted grant or revive a locked view', (t) => {
  const verified = 1000000000;
  let wall = verified + 500;
  let ticks = 0;
  let locks = 0;
  const events = new EventTarget();
  const check = watchAccess(
    () => ({ verified, expires: verified + 1000 }),
    () => locks++,
    { page: events, host: events, wall: () => wall, ticks: () => ticks },
  );
  t.after(() => events.dispatchEvent(new Event('business-access-revoked')));
  assert.equal(check(), true);
  wall = verified + 100;
  ticks = 499;
  assert.equal(check(), true);
  ticks++;
  events.dispatchEvent(new Event('pageshow'));
  assert.equal(locks, 1);
  assert.equal(check(), false);
  events.dispatchEvent(new Event('business-access-revoked'));
  assert.equal(locks, 1);
});

test('restoring a page checks the current system clock after sleep', (t) => {
  const events = new EventTarget();
  const verified = Date.now();
  let locks = 0;
  const check = watchAccess(
    () => ({ verified }),
    () => locks++,
    { page: events, host: events },
  );
  t.after(() => events.dispatchEvent(new Event('business-access-revoked')));
  assert.equal(check(), true);
  t.mock.method(Date, 'now', () => verified + 86400001);
  events.dispatchEvent(new Event('pageshow'));
  assert.equal(locks, 1);
  assert.equal(check(), false);
});
