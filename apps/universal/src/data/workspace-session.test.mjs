import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkspaceSession } from './workspace-session.ts';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture(t) {
  const calls = [];
  const stores = [];
  const fixtures = [
    { userId: 'fixture-a', organizationId: 'fixture' },
    { userId: 'fixture-b', organizationId: 'fixture' },
  ];
  let activeAdmission = true;
  const retirement = new Set();
  const admission = {
    options: {
      scope: { userId: 'staging-user', organizationId: 'staging-company' },
      access: { kind: 'verified' },
    },
    recordCount: 1,
    observedAt: '2026-12-25T12:00:00Z',
    expiresAt: '2026-12-25T12:15:00Z',
    assertCurrent() {
      if (!activeAdmission) throw new Error('retired admission');
    },
    async install(store) {
      calls.push(['install', store]);
      this.assertCurrent();
      store.installed = true;
    },
    subscribeRetirement(callback) {
      if (!activeAdmission) callback();
      retirement.add(callback);
      return () => retirement.delete(callback);
    },
    close() {
      if (!activeAdmission) return;
      activeAdmission = false;
      for (const callback of [...retirement]) callback();
      retirement.clear();
    },
  };
  const dependencies = {
    fixtures,
    async open(options) {
      calls.push(['open', options]);
      let active = true;
      const listeners = new Set();
      const store = {
        mode: options.access.kind,
        scope: options.scope,
        can: (action) =>
          options.access.kind === 'fixture' || action === 'record:read',
        isActive: () => active,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async flush() {
          calls.push(['flush', store]);
        },
        async getSettings() {
          calls.push(['settings', store]);
          return { syncEnabled: false };
        },
        async setSyncEnabled(value) {
          calls.push(['sync', store, value]);
        },
        async close() {
          calls.push(['close', store]);
          active = false;
          for (const callback of [...listeners]) callback();
        },
        async revoke() {
          calls.push(['revoke', store]);
          active = false;
          for (const callback of [...listeners]) callback();
        },
      };
      stores.push(store);
      return store;
    },
    async seed(store) {
      calls.push(['seed', store]);
    },
    devices(options) {
      calls.push(['devices', options]);
      return {
        scope: options.scope,
        async close() {
          calls.push(['devices-close', options]);
        },
      };
    },
    async loadAdmission() {
      calls.push(['admission']);
      return admission;
    },
  };
  const session = new WorkspaceSession(dependencies);
  t.after(() => session.dispose());
  return { calls, stores, session, dependencies, admission };
}

test('installs a fresh staging read before publishing it in the same workspace', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const previous = f.session.getSnapshot().store;
  const snapshots = [];
  f.session.subscribe(() => {
    const state = f.session.getSnapshot();
    if (state.store?.mode === 'verified') snapshots.push(state.store.installed);
  });
  await f.session.openStaging();
  const state = f.session.getSnapshot();
  assert.equal(state.kind, 'staging');
  assert.equal(state.store.mode, 'verified');
  assert.equal(state.devices, null);
  assert.equal(state.admission.recordCount, 1);
  assert.equal(state.syncEnabled, false);
  assert.equal(previous.isActive(), false);
  assert.deepEqual(snapshots, [true, true]);
  assert.equal(
    f.calls.filter(
      ([name, store]) => name === 'settings' && store.mode === 'verified',
    ).length,
    0,
  );
  assert.equal(f.calls.filter(([name]) => name === 'devices').length, 1);
  await assert.rejects(f.session.setSyncEnabled(true), /not available/);
});

test('a failed draft drain keeps the same editor owner and prevents network admission', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const old = f.session.getSnapshot().store;
  old.flush = async () => {
    throw new Error('disk full');
  };
  await assert.rejects(f.session.openStaging(), /disk full/);
  assert.equal(f.session.getSnapshot().store, old);
  assert.equal(f.session.isCurrentScope(old), true);
  assert.equal(f.session.getSnapshot().switching, false);
  assert.match(f.session.getSnapshot().error, /still open/);
  assert.equal(
    f.calls.some(([name]) => name === 'admission'),
    false,
  );
  assert.equal(f.stores.length, 1);
});

test('staging retirement clears the visible store immediately while cleanup is pending', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const old = f.session.getSnapshot().store;
  const cleanup = deferred();
  old.revoke = () => cleanup.promise;
  f.admission.close();
  assert.equal(f.session.getSnapshot().store, null);
  assert.equal(f.session.getSnapshot().devices, null);
  assert.equal(f.session.getSnapshot().admission, null);
  assert.equal(f.session.getSnapshot().kind, 'staging');
  assert.equal(f.session.isCurrentScope(old), false);
  assert.match(f.session.getSnapshot().error, /access ended/);
  cleanup.resolve();
  await Promise.resolve();
  await Promise.resolve();
});

test('expiry during a pending installation never publishes its records', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const pending = deferred();
  const entered = deferred();
  f.admission.install = async () => {
    entered.resolve();
    await pending.promise;
  };
  const transition = f.session.openStaging();
  await entered.promise;
  f.admission.close();
  pending.resolve();
  await assert.rejects(transition, /retired admission/);
  assert.equal(f.session.getSnapshot().store.mode, 'fixture');
  assert.equal(f.stores[1].isActive(), false);
  assert.equal(f.calls.filter(([name]) => name === 'revoke').length, 1);
});

test('disposal while native storage is opening closes the late connection', async (t) => {
  const f = fixture(t);
  const opened = deferred();
  const original = f.dependencies.open;
  f.dependencies.open = async (options) => {
    const store = await original(options);
    await opened.promise;
    return store;
  };
  const starting = f.session.start();
  await Promise.resolve();
  await f.session.dispose();
  opened.resolve();
  await assert.rejects(starting, /retired/);
  assert.equal(f.stores[0].isActive(), false);
  assert.equal(f.session.getSnapshot().store, null);
});

test('a denied staging request preserves fixture drafts and never retries automatically', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const old = f.session.getSnapshot().store;
  let requests = 0;
  f.dependencies.loadAdmission = async () => {
    requests++;
    throw new Error('forbidden');
  };
  await assert.rejects(f.session.openStaging(), /forbidden/);
  assert.equal(requests, 1);
  assert.equal(f.session.getSnapshot().store, old);
  assert.equal(old.isActive(), true);
  assert.equal(f.session.getSnapshot().switching, false);
});

test('returning to the fixture opens its separate namespace without seeding a staging store', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.switchAccount();
  await f.session.openStaging();
  await f.session.returnToFixture();
  const state = f.session.getSnapshot();
  assert.equal(state.kind, 'fixture');
  assert.equal(state.account, 1);
  assert.equal(state.store.scope.userId, 'fixture-b');
  assert.equal(state.admission, null);
  assert.equal(
    f.calls.filter(
      ([name, store]) => name === 'seed' && store.mode === 'verified',
    ).length,
    0,
  );
  assert.equal(f.session.isCurrentScope(state.store, state.devices), true);
});

test('a second switch cannot race a pending activation', async (t) => {
  const f = fixture(t);
  const pending = deferred();
  const originalSeed = f.dependencies.seed;
  f.dependencies.seed = async (store) => {
    await pending.promise;
    await originalSeed(store);
  };
  const opening = f.session.start();
  await assert.rejects(f.session.openStaging(), /busy/);
  pending.resolve();
  await opening;
  assert.equal(f.stores.length, 1);
  assert.equal(f.session.getSnapshot().switching, false);
});

test('a voluntary switch clears the retired staging view before asynchronous close finishes', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const old = f.session.getSnapshot().store;
  const close = old.close;
  const entered = deferred();
  const cleanup = deferred();
  old.close = async () => {
    await close();
    entered.resolve();
    await cleanup.promise;
  };
  const returning = f.session.returnToFixture();
  await entered.promise;
  assert.equal(old.isActive(), false);
  assert.equal(f.session.getSnapshot().store, null);
  assert.equal(f.session.getSnapshot().admission, null);
  assert.equal(f.session.isCurrentScope(old), false);
  cleanup.resolve();
  await returning;
  assert.equal(f.session.getSnapshot().store.mode, 'fixture');
  assert.equal(f.session.getSnapshot().switching, false);
});
