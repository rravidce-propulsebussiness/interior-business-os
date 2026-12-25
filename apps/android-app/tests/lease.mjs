import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evictionKeys,
  remaining,
  watchAccess,
  canHoldNavigation,
  matchesNavigationReply,
} from '../runtime/lease.mjs';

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

test('expired and superseded views do not evict unrelated forms', () => {
  const current = { module: 'projects', version: 'new', verified: 10 };
  const pages = new Map();
  for (const name of ['leads', 'settings', 'orders', 'finance'])
    pages.set(name, { module: name, verified: 10 });
  pages.set('expired', { verified: 10, expires: 20 });
  pages.set('old', { ...current, version: 'old' });
  pages.set('active', current);
  assert.deepEqual(evictionKeys(pages, current, undefined, 20), [
    'expired',
    'old',
  ]);
});

test('view limits evict the least recently used authorized entries', () => {
  const pages = new Map();
  for (let i = 0; i < 9; i++) pages.set(i, { module: i, verified: 10 });
  assert.deepEqual(evictionKeys(pages, pages.get(8), 4, 20), [0, 1, 2, 3]);
  assert.deepEqual(evictionKeys(pages, pages.get(8), 6, 20), [0]);
});

test('slow navigation can hold only a valid mounted destination', () => {
  const current = { active: '/dashboard', currentUrl: '/dashboard' };
  const target = { version: 'saved', verified: 100, expires: 200 };
  assert.equal(canHoldNavigation(current, target, 199), true);
  assert.equal(canHoldNavigation(current, target, 200), false);
  assert.equal(canHoldNavigation(current, null, 199), false);
  for (const field of ['resume', 'review', 'pop'])
    assert.equal(
      canHoldNavigation({ ...current, [field]: true }, target, 199),
      false,
    );
  assert.equal(
    canHoldNavigation(
      { ...current, currentUrl: '/dashboard/projects' },
      target,
      199,
    ),
    false,
  );
});

test('strict navigation rejects stale same-route replies and missing IDs', () => {
  const waiting = { url: '/dashboard/projects', requestId: '3' };
  assert.equal(matchesNavigationReply(waiting, waiting, true), true);
  assert.equal(
    matchesNavigationReply(waiting, { ...waiting, requestId: '2' }, true),
    false,
  );
  assert.equal(
    matchesNavigationReply(waiting, { url: waiting.url }, true),
    false,
  );
  assert.equal(matchesNavigationReply(waiting, { url: waiting.url }), true);
  assert.equal(matchesNavigationReply(null, waiting, true), false);
  assert.equal(
    matchesNavigationReply(waiting, { ...waiting, url: '/dashboard' }, true),
    false,
  );
});
