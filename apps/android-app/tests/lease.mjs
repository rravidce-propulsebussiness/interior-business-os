import test from 'node:test';
import assert from 'node:assert/strict';
import { remaining } from '../runtime/lease.mjs';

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
