import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelUndispatched,
  claim,
  confirm,
  holdUnknown,
  newEntry,
  permits,
  retryProvenUncommitted,
  sameOriginal,
} from './outbox.ts';

const scope = {
  userId: '00000000-0000-0000-0000-000000000001',
  organizationId: '00000000-0000-0000-0000-000000000002',
};
const other = { ...scope, organizationId: scope.userId };
const command = {
  scope,
  id: '00000000-0000-0000-0000-000000000003',
  operation: 'cmd_create_lead',
  body: '{"name":"Synthetic fixture"}',
};
const queued = () => newEntry(command);
const sending = () => claim(queued(), scope, 10);
const receipt = { ...command, receipt: '{"created":true}' };

test('new command starts unsent and retains original scope', () => {
  const entry = queued();
  assert.equal(entry.state, 'queued');
  assert.equal(entry.attempts, 0);
  assert.notEqual(entry.scope, scope);
  assert.ok(sameOriginal(entry, command));
  assert.throws(() => newEntry({ ...command, body: 'invalid JSON' }));
  assert.throws(() => newEntry({ ...command, id: 'invalid' }));
});

test('dispatch is scoped and cannot double-claim', () => {
  assert.throws(() => claim(queued(), other, 10));
  assert.throws(() => claim(sending(), scope, 10));
  assert.equal(sending().attempts, 1);
});

test('uncertain dispatch is held even after serialization and restart', () => {
  const entry = holdUnknown(JSON.parse(JSON.stringify(sending())));
  assert.equal(entry.state, 'unknown');
  assert.throws(() => claim(entry, scope, 100_000));
  assert.throws(() => cancelUndispatched(entry));
  assert.throws(() => retryProvenUncommitted(entry, 100_000));
});

test('exact receipt recovers unknown result and repeated receipt is harmless', () => {
  const entry = confirm(holdUnknown(sending()), receipt);
  assert.equal(entry.state, 'confirmed');
  assert.equal(confirm(entry, receipt), entry);
  assert.throws(() => confirm(entry, { ...receipt, receipt: 'different' }));
});

test('cross-tenant, changed payload and premature receipts fail closed', () => {
  assert.throws(() => confirm(sending(), { ...receipt, scope: other }));
  assert.throws(() => confirm(sending(), { ...receipt, body: '{}' }));
  assert.throws(() => confirm(sending(), { ...receipt, operation: 'other' }));
  assert.throws(() => confirm(queued(), receipt));
});

test('only never-dispatched entries may be cancelled', () => {
  assert.equal(cancelUndispatched(queued()).state, 'cancelled');
  assert.throws(() => cancelUndispatched(sending()));
  assert.throws(() =>
    cancelUndispatched(retryProvenUncommitted(sending(), 10)),
  );
});

test('retry uses bounded backoff and prevents early dispatch', () => {
  let entry = sending();
  for (let i = 0; i < 20; i++) {
    entry = retryProvenUncommitted(entry, 100);
    assert.ok(entry.nextAttemptAt <= 300_100);
    assert.throws(() => claim(entry, scope, entry.nextAttemptAt - 1));
    entry = claim(entry, scope, entry.nextAttemptAt);
  }
});

test('offline lease denies expired, future, wrong scope and missing grant', () => {
  const lease = {
    scope,
    issuedAt: 100,
    expiresAt: 200,
    permissions: ['lead.view'],
  };
  assert.ok(permits(lease, scope, 'lead.view', 150));
  assert.equal(permits(lease, scope, 'lead.view', 200), false);
  assert.equal(permits(lease, scope, 'lead.view', 99), false);
  assert.equal(permits(lease, other, 'lead.view', 150), false);
  assert.equal(permits(lease, scope, 'lead.manage', 150), false);
  assert.equal(permits(null, scope, 'lead.view', 150), false);
});
