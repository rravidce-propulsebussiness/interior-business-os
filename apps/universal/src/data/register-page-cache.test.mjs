import assert from 'node:assert/strict';
import test from 'node:test';
import { createRegisterPageCache } from './register-page-cache.ts';

test('register pages cannot cross workspace owners or durable generations', () => {
  const cache = createRegisterPageCache();
  const a = {};
  const b = {};
  cache.remember(a, 1, 'projects', 'private A');
  assert.equal(cache.peek(a, 1, 'projects'), 'private A');
  assert.equal(cache.peek(b, 1, 'projects'), undefined);
  assert.equal(cache.peek(a, 2, 'projects'), undefined);
  cache.remember(a, 2, 'leads', 'new generation');
  cache.remember(a, 1, 'leads', 'late');
  cache.forget(a, 1, 'leads');
  assert.equal(cache.peek(a, 1, 'projects'), undefined);
  assert.equal(cache.peek(a, 2, 'leads'), 'new generation');
});

test('register cache bounds retained pages and invalidates a failed read', () => {
  const cache = createRegisterPageCache(2);
  const owner = {};
  cache.remember(owner, 1, 'one', 1);
  cache.remember(owner, 1, 'two', 2);
  cache.remember(owner, 1, 'one', 3);
  cache.remember(owner, 1, 'three', 4);
  assert.equal(cache.peek(owner, 1, 'two'), undefined);
  assert.equal(cache.peek(owner, 1, 'one'), 3);
  cache.forget(owner, 1, 'one');
  assert.equal(cache.peek(owner, 1, 'one'), undefined);
});
