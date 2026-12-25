import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionController, isGrantCurrent, MAX_GRANT_LIFETIME_MS } from './session-grant.ts';

const version = 'a'.repeat(64);
const baseGrant = (overrides = {}) => ({
  scope: { userId: 'u1', organizationId: 'o1' },
  sessionId: 'sess-1',
  issuedAt: 1000,
  expiresAt: 10_000,
  permissions: ['leads.view', 'leads.manage'],
  version,
  ...overrides,
});

test('grant validates exact exclusive expiry and maximum lifetime', () => {
  assert.equal(isGrantCurrent(baseGrant(), 1000), true);
  assert.equal(isGrantCurrent(baseGrant(), 9999), true);
  assert.equal(isGrantCurrent(baseGrant(), 10_000), false);
  assert.equal(isGrantCurrent(baseGrant(), 999), false);
  assert.equal(isGrantCurrent(baseGrant({ version: 'bad' }), 2000), false);
  assert.equal(
    isGrantCurrent(baseGrant({ expiresAt: 1000 + MAX_GRANT_LIFETIME_MS + 1 }), 2000),
    false,
  );
  assert.equal(isGrantCurrent(null, 2000), false);
});

test('sync defaults OFF and account switch permanently retires previous handle', () => {
  let clock = 2000;
  const controller = createSessionController(() => clock);
  const first = controller.activate(baseGrant());
  assert.equal(first.active(), true);
  assert.equal(first.syncEnabled(), false);
  assert.equal(first.hasPermission('leads.view'), true);
  assert.equal(first.hasPermission('finance.manage'), false);

  first.setSyncEnabled(true);
  assert.equal(first.syncEnabled(), true);

  const second = controller.activate(
    baseGrant({ scope: { userId: 'u2', organizationId: 'o2' }, sessionId: 'sess-2', permissions: ['projects.view'] }),
  );
  assert.equal(first.active(), false);
  assert.equal(first.syncEnabled(), false);
  assert.equal(first.hasPermission('leads.view'), false);
  assert.throws(() => first.setSyncEnabled(false));

  assert.equal(second.active(), true);
  assert.equal(second.syncEnabled(), false);
  assert.deepEqual(controller.currentScope(), { userId: 'u2', organizationId: 'o2' });
  assert.equal(second.matchesScope({ userId: 'u1', organizationId: 'o1' }), false);

  clock = 10_000;
  assert.equal(second.active(), false);
  assert.equal(second.hasPermission('projects.view'), false);
  assert.equal(controller.currentScope(), null);
});

test('retireAll clears current owner cleanly', () => {
  const controller = createSessionController(() => 2000);
  const handle = controller.activate(baseGrant());
  controller.retireAll();
  assert.equal(handle.active(), false);
  assert.equal(controller.currentScope(), null);
});
