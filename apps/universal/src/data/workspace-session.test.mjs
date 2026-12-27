import { networkAvailable } from './network-availability.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkspaceSession } from './workspace-session.ts';
import { foregroundSubmissions } from './foreground-submissions.ts';
import { WorkspaceInitializationError } from './workspace-encryption-key.ts';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture(t, fixturePreference) {
  const calls = [];
  const stores = [];
  const fixtures = [
    { userId: 'fixture-a', organizationId: 'fixture' },
    { userId: 'fixture-b', organizationId: 'fixture' },
  ];
  let activeAdmission = true;
  const installed = new WeakSet();
  const retirement = new Set();
  const lifecycleListeners = new Set();
  const timers = new Set();
  const readActions = ['record:read', 'projection:replace', 'projection:delta'];
  const makeAuthority = (actions) =>
    Object.freeze({
      capabilities: Object.freeze([
        Object.freeze({
          module: 'leads',
          domain: 'lead',
          projection: 'lead-root-v1',
          scope: Object.freeze({ kind: 'organization' }),
          actions: Object.freeze([...actions]),
        }),
      ]),
    });
  let authority = makeAuthority(readActions);
  const admission = {
    options: {
      scope: { userId: 'staging-user', organizationId: 'staging-company' },
      access: { kind: 'verified', getAuthority: () => authority },
      now: () => Date.parse('2026-12-25T12:00:00Z'),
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
      installed.add(store);
    },
    assertInstalled(store) {
      this.assertCurrent();
      if (!installed.has(store) || !store.isActive())
        throw new Error('Admission is not installed in this store');
    },
    createSynchronizer(store, policy) {
      calls.push(['coordinator', store]);
      return {
        async refresh() {
          if (!policy.enabled() || !policy.online()) return 'blocked';
          calls.push(['refresh', store]);
          return 'unchanged';
        },
        nextAllowedAt: () => 0,
        close: () => admission.close(),
      };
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
    fixturePreference,
    lifecycle: {
      isForeground: () => true,
      subscribe(listener) {
        lifecycleListeners.add(listener);
        return () => lifecycleListeners.delete(listener);
      },
    },
    schedule(callback, delay) {
      const timer = { callback, delay };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    async open(options) {
      calls.push(['open', options]);
      let active = true;
      const listeners = new Set();
      const store = {
        mode: options.access.kind,
        scope: options.scope,
        hasEverAdmittedEdit: false,
        can: (action) =>
          options.access.kind === 'fixture' || action === 'record:read',
        isActive: () => active,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        emitChange(change) {
          for (const callback of [...listeners]) callback(change);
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
  session.setOnline(true);
  t.after(() => session.dispose());
  return {
    calls,
    stores,
    session,
    dependencies,
    admission,
    timers,
    lifecycleListeners,
    setActions: (actions) => {
      authority = makeAuthority(actions);
    },
    readActions,
  };
}

test('a new session reopens the selected fixture without opening the other one', async (t) => {
  let account = 0;
  const preferences = {
    read: async () => account,
    write: async (value) => {
      account = value;
    },
  };
  const first = fixture(t, preferences);
  await first.session.start();
  await first.session.switchAccount();
  assert.equal(account, 1);
  const scope = first.session.getSnapshot().store.scope;
  await first.session.dispose();
  const restarted = fixture(t, preferences);
  await restarted.session.start();
  assert.equal(restarted.session.getSnapshot().account, 1);
  assert.deepEqual(restarted.session.getSnapshot().store.scope, scope);
  assert.equal(restarted.calls.filter(([event]) => event === 'open').length, 1);
});

test('a failed workspace drain preserves the restart selection', async (t) => {
  const writes = [];
  const f = fixture(t, {
    read: async () => 0,
    write: async (account) => {
      writes.push(account);
    },
  });
  await f.session.start();
  f.session.getSnapshot().store.flush = async () => {
    throw new Error('Pending draft');
  };
  await assert.rejects(f.session.switchAccount(), /Pending draft/);
  assert.deepEqual(writes, []);
  assert.equal(f.session.getSnapshot().account, 0);
});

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

const gateProjectId = '55555555-5555-4555-8555-555555555555';
function projectFixture(t, returnedProject = gateProjectId) {
  const f = fixture(t);
  const admission = {
    ...f.admission,
    kind: 'project-gate',
    projectId: returnedProject,
    canSubmit: true,
  };
  f.dependencies.loadProjectGateAdmission = async (projectId) => {
    f.calls.push(['project-admission', projectId]);
    return admission;
  };
  return { ...f, gate: admission };
}
test('installs an exact project in the same session without a lead synchronizer or widened snapshot', async (t) => {
  const f = projectFixture(t);
  await f.session.start();
  const prior = f.session.getSnapshot().store;
  await f.session.openStagingProject(gateProjectId);
  const state = f.session.getSnapshot();
  assert.equal(prior.isActive(), false);
  assert.equal(state.kind, 'staging');
  assert.equal(state.admission.projectId, gateProjectId);
  assert.equal(state.readSync, null);
  assert.equal(state.devices, null);
  assert.equal(state.syncEnabled, false);
  assert.equal(f.session.getProjectGateReadAdmission(state.store), f.gate);
  assert.throws(() => f.session.getStagingReadAdmission(state.store));
  assert.throws(() =>
    f.session.getProjectGateReadAdmission({ ...state.store }),
  );
  assert.deepEqual(
    f.calls.filter(([name]) => ['admission', 'coordinator'].includes(name)),
    [],
  );
  assert.deepEqual(Object.keys(state.admission).sort(), [
    'expiresAt',
    'observedAt',
    'projectId',
    'recordCount',
  ]);
});
test('rejects a mismatched project parent before publishing a replacement store', async (t) => {
  const f = projectFixture(t, '66666666-6666-4666-8666-666666666666');
  await f.session.start();
  const previous = f.session.getSnapshot().store;
  await assert.rejects(f.session.openStagingProject(gateProjectId));
  assert.equal(f.session.getSnapshot().store, previous);
  assert.equal(previous.isActive(), true);
  assert.equal(f.stores.filter((store) => store.mode === 'verified').length, 0);
  assert.throws(() => f.gate.assertCurrent());
});
test('rejects invalid project identifiers without starting a transition', async (t) => {
  const f = projectFixture(t);
  await f.session.start();
  const before = f.session.getSnapshot();
  await assert.rejects(async () =>
    f.session.openStagingProject('../different'),
  );
  assert.equal(f.session.getSnapshot(), before);
  assert.equal(
    f.calls.filter(([name]) => name === 'project-admission').length,
    0,
  );
});
test('keeps the exact project drain barrier when prior editor work cannot flush', async (t) => {
  const f = projectFixture(t);
  await f.session.start();
  const store = f.session.getSnapshot().store;
  store.flush = async () => {
    throw new Error('retained input has not saved');
  };
  await assert.rejects(
    f.session.openStagingProject(gateProjectId),
    /not saved/,
  );
  assert.equal(store.isActive(), true);
  assert.equal(
    f.calls.filter(([name]) => name === 'project-admission').length,
    0,
  );
  store.flush = async () => {};
});
test('retires the exact project bridge on lifecycle changes and does not start a lead timer', async (t) => {
  const f = projectFixture(t);
  await f.session.start();
  await f.session.openStagingProject(gateProjectId);
  const store = f.session.getSnapshot().store;
  for (const listener of [...f.lifecycleListeners]) listener();
  assert.throws(() => f.session.getProjectGateReadAdmission(store));
  assert.equal(f.timers.size, 0);
});

test('exposes only the exact live installed staging parent without serializing it or classifying editing', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const fixtureStore = f.session.getSnapshot().store;
  assert.throws(
    () => f.session.getStagingReadAdmission(fixtureStore),
    /not available/,
  );
  await f.session.openStaging();
  const snapshot = f.session.getSnapshot();
  const store = snapshot.store;
  assert.equal(f.session.getStagingReadAdmission(store), f.admission);
  assert.equal(f.session.getSnapshot(), snapshot);
  assert.equal(store.hasEverAdmittedEdit, false);
  assert.deepEqual(Object.keys(snapshot.admission).sort(), [
    'expiresAt',
    'observedAt',
    'recordCount',
  ]);
  assert.doesNotThrow(() => JSON.stringify(snapshot.admission));
  assert.throws(
    () => f.session.getStagingReadAdmission({ ...store }),
    /not available/,
  );
  assert.throws(
    () => f.session.getStagingReadAdmission(fixtureStore),
    /not available/,
  );
  f.session.noteEditingAdmitted(store);
  assert.equal(f.session.getStagingReadAdmission(store), f.admission);
});

test('an admission bridge rejects retired, replaced and disposed owners', async (t) => {
  const f = fixture(t);
  const replacement = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const old = f.session.getSnapshot().store;
  f.dependencies.loadAdmission = async () => replacement.admission;
  await f.session.openStaging();
  const current = f.session.getSnapshot().store;
  assert.notEqual(current, old);
  assert.throws(() => f.session.getStagingReadAdmission(old), /not available/);
  assert.equal(
    f.session.getStagingReadAdmission(current),
    replacement.admission,
  );
  replacement.admission.close();
  assert.throws(
    () => f.session.getStagingReadAdmission(current),
    /not available/,
  );
  await f.session.dispose();
  assert.throws(
    () => f.session.getStagingReadAdmission(current),
    /not available/,
  );
});

test('a voluntary switch cannot expose a parent while the old store drain is pending', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const store = f.session.getSnapshot().store;
  const entered = deferred();
  const drain = deferred();
  t.after(() => drain.resolve());
  store.flush = async () => {
    entered.resolve();
    await drain.promise;
  };
  const returning = f.session.returnToFixture();
  await entered.promise;
  assert.equal(store.isActive(), true);
  assert.throws(
    () => f.session.getStagingReadAdmission(store),
    /not available/,
  );
  drain.resolve();
  await returning;
  assert.throws(
    () => f.session.getStagingReadAdmission(store),
    /not available/,
  );
  assert.throws(
    () => f.session.getStagingReadAdmission(f.session.getSnapshot().store),
    /not available/,
  );
});

test('an installed candidate is unavailable until the session publishes the completed owner', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const install = f.admission.install.bind(f.admission);
  f.admission.install = async (store) => {
    await install(store);
    assert.throws(
      () => f.session.getStagingReadAdmission(store),
      /not available/,
    );
  };
  await f.session.openStaging();
  assert.equal(
    f.session.getStagingReadAdmission(f.session.getSnapshot().store),
    f.admission,
  );
});

test('the bridge denies a failed installed-parent guard and retirement during that synchronous check', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const store = f.session.getSnapshot().store;
  const installed = f.admission.assertInstalled.bind(f.admission);
  f.admission.assertInstalled = () => {
    throw new Error('wrong installation');
  };
  assert.throws(
    () => f.session.getStagingReadAdmission(store),
    /not available/,
  );
  assert.equal(f.session.getSnapshot().store, store);
  f.admission.assertInstalled = (candidate) => {
    installed(candidate);
    f.admission.close();
  };
  assert.throws(
    () => f.session.getStagingReadAdmission(store),
    /not available/,
  );
  assert.equal(f.session.getSnapshot().store, null);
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
  const entered = deferred();
  const original = f.dependencies.open;
  f.dependencies.open = async (options) => {
    const store = await original(options);
    entered.resolve();
    await opened.promise;
    return store;
  };
  const starting = f.session.start();
  await entered.promise;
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

test('automatic read pause is session state and manual refresh does not write workspace settings', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  assert.equal(f.timers.size, 1);
  assert.equal([...f.timers][0].delay, 30_000);
  f.session.setStagingReadsPaused(true);
  assert.equal(f.timers.size, 0);
  assert.equal(await f.session.refreshStagingLeads(), 'unchanged');
  assert.equal(f.session.getSnapshot().readSync.paused, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.calls.filter(([name]) => name === 'refresh').length, 1);
  assert.equal(f.calls.filter(([name]) => name === 'sync').length, 0);
  f.session.setOnline(false);
  assert.equal(await f.session.refreshStagingLeads(), 'blocked');
  f.session.setStagingReadsPaused(false);
  assert.equal(f.timers.size, 0);
  f.session.setOnline(true);
  assert.equal(f.timers.size, 1);
  assert.equal([...f.timers][0].delay, 1);
});

test('a physical lifecycle event cancels scheduling and requires a fresh explicit admission', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  assert.equal(f.timers.size, 1);
  for (const listener of [...f.lifecycleListeners]) listener();
  assert.equal(f.timers.size, 0);
  assert.equal(f.session.getSnapshot().store, null);
  assert.equal(f.session.getSnapshot().readSync, null);
  for (const listener of [...f.lifecycleListeners]) listener();
  f.session.setOnline(true);
  assert.equal(await f.session.refreshStagingLeads(), 'revoked');
  assert.equal(f.calls.filter(([name]) => name === 'admission').length, 1);
});

test('an offline open cannot dispatch a bootstrap and retains the fixture owner', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const previous = f.session.getSnapshot().store;
  f.session.setOnline(false);
  await assert.rejects(f.session.openStaging(), /Connect before/);
  assert.equal(f.session.getSnapshot().store, previous);
  assert.equal(f.calls.filter(([name]) => name === 'admission').length, 0);
});

for (const kind of [
  'initial-edit-capability',
  'later-edit-admission',
  'intrinsic-store-edit-history',
  'missing-store-edit-history',
]) {
  test(`${kind} permanently preserves unresolved editor failure barriers`, async (t) => {
    const f = fixture(t);
    if (kind === 'initial-edit-capability')
      f.setActions([...f.readActions, 'draft:write']);
    await f.session.start();
    await f.session.openStaging();
    const store = f.session.getSnapshot().store;
    if (kind === 'later-edit-admission') f.session.noteEditingAdmitted(store);
    if (kind === 'intrinsic-store-edit-history')
      Object.defineProperty(store, 'hasEverAdmittedEdit', { get: () => true });
    if (kind === 'missing-store-edit-history') delete store.hasEverAdmittedEdit;
    // Even if current permissions return to read-only after an edit grant
    // expires, previously accepted unsaved work must still block a switch.
    f.setActions(f.readActions);
    store.flush = async () => {
      throw new Error('unsaved editor');
    };
    await assert.rejects(f.session.returnToFixture(), /unsaved editor/);
    assert.equal(f.session.getSnapshot().store, store);
    assert.equal(f.session.getSnapshot().kind, 'staging');
    assert.equal(store.isActive(), true);
    assert.equal(f.calls.filter(([name]) => name === 'revoke').length, 0);
  });
}

test('a canceled timer cannot dispatch or clear a newer resumed timer even if its callback is already queued', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const canceled = [...f.timers][0];
  f.session.setStagingReadsPaused(true);
  f.session.setStagingReadsPaused(false);
  const current = [...f.timers][0];
  assert.notEqual(current, canceled);
  canceled.callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.calls.filter(([name]) => name === 'refresh').length, 0);
  assert.equal(f.timers.has(current), true);
  f.session.setStagingReadsPaused(true);
  assert.equal(f.timers.size, 0);
});

test('read generation fences late results even before a view observes the new snapshot', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const { store, generation } = f.session.getSnapshot();
  assert.equal(f.session.isCurrentScope(store, undefined, generation), true);
  f.session.refreshView();
  const next = f.session.getSnapshot();
  assert.equal(next.store, store);
  assert.ok(next.generation > generation);
  assert.equal(f.session.isCurrentScope(store), true);
  assert.equal(f.session.isCurrentScope(store, undefined, generation), false);
  assert.equal(
    f.session.isCurrentScope(store, undefined, next.generation),
    true,
  );
  await f.session.switchAccount();
  assert.equal(
    f.session.isCurrentScope(store, undefined, next.generation),
    false,
  );
});

test('automatic delivery is opt-in and confined to the current verified activation', async (t) => {
  const f = fixture(t);
  await f.session.start();
  assert.throws(
    () => f.session.setAutoSendEnabled(f.session.getSnapshot().store, true),
    /current staging access/,
  );
  await f.session.openStaging();
  const { store } = f.session.getSnapshot();
  assert.equal(f.session.getSnapshot().autoSendEnabled, false);
  const scheduler = foregroundSubmissions(store);
  let sent = 0;
  f.session.setOnline(false);
  scheduler.register('one', async () => {
    sent++;
    return 'done';
  });
  f.session.setOnline(true);
  await scheduler.settle();
  assert.equal(sent, 0);
  f.session.setAutoSendEnabled(store, true);
  await scheduler.settle();
  assert.equal(sent, 1);
  assert.equal(f.session.getSnapshot().autoSendEnabled, true);
  f.session.setOnline(false);
  scheduler.register('two', async () => {
    sent++;
    return 'done';
  });
  await f.session.returnToFixture();
  f.session.setOnline(true);
  await scheduler.settle();
  assert.equal(sent, 1);
  assert.equal(f.session.getSnapshot().autoSendEnabled, false);
  assert.throws(
    () => f.session.setAutoSendEnabled(store, true),
    /current staging access/,
  );
});

test('offline storage initialization failure reports only its stage and retries the same local workspace', async (t) => {
  const f = fixture(t);
  f.session.setOnline(false);
  const open = f.dependencies.open;
  const attempts = [];
  const failure = new WorkspaceInitializationError('key-file-inspection');
  failure.message = 'private path or other sensitive native detail';
  f.dependencies.open = async (options) => {
    attempts.push(options);
    if (attempts.length === 1) throw failure;
    return open(options);
  };
  await assert.rejects(f.session.start(), (error) => error === failure);
  const failed = f.session.getSnapshot();
  assert.equal(failed.store, null);
  assert.equal(failed.switching, false);
  assert.match(failed.error, /Storage stage: key-file-inspection/);
  assert.doesNotMatch(failed.error, /private path/);
  await f.session.returnToFixture();
  const recovered = f.session.getSnapshot();
  assert.equal(recovered.store.mode, 'fixture');
  assert.equal(recovered.error, null);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(
    f.calls.some(([name]) => name === 'admission'),
    false,
  );
});

test('navigation preferences do not invalidate fixture business data', async (t) => {
  const f = fixture(t);
  await f.session.start();
  const owner = f.session.getSnapshot().store;
  const generation = f.session.getSnapshot().generation;
  owner.emitChange('navigation-preference');
  assert.equal(f.session.getSnapshot().generation, generation);
  owner.emitChange();
  assert.equal(f.session.getSnapshot().generation, generation + 1);
  await f.session.openStaging();
  const staging = f.session.getSnapshot();
  staging.store.emitChange('navigation-preference');
  assert.equal(f.session.getSnapshot().generation, staging.generation + 1);
});

test('network handoff cannot resume a paused lead feed', async (t) => {
  const f = fixture(t);
  await f.session.start();
  await f.session.openStaging();
  const observe = (isConnected, isInternetReachable) =>
    f.session.setOnline(networkAvailable({ isConnected, isInternetReachable }));
  for (const state of [
    [false, true],
    [undefined, true],
    [true, false],
    [undefined, undefined],
  ]) {
    observe(...state);
    assert.equal(f.timers.size, 0);
    assert.equal(await f.session.refreshStagingLeads(), 'blocked');
  }
  f.session.setStagingReadsPaused(true);
  observe(true, true);
  assert.equal(f.timers.size, 0);
  observe(false, false);
  f.session.setStagingReadsPaused(false);
  observe(true, undefined);
  assert.equal(f.timers.size, 1);
  assert.equal([...f.timers][0].delay, 1);
  assert.equal(f.calls.filter(([name]) => name === 'refresh').length, 0);
});
