import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpdateCoordinator } from './update-policy.ts';

const manifest = {
  available: true,
  rollback: false,
  id: 'update-1',
  runtimeVersion: 'runtime-3',
};
function setup(overrides = {}) {
  const state = {
    runtime: {
      enabled: true,
      url: 'https://updates.example.test/project',
      runtimeVersion: 'runtime-3',
      channel: 'production',
      signingCertificateConfigured: true,
      signingKeyId: 'fixture',
      antiBrickingEnabled: true,
      automaticNativeChecksDisabled: true,
    },
    activity: {
      activeCall: false,
      activeTransaction: false,
      dirtyForms: false,
    },
    calls: [],
    ...overrides,
  };
  const coordinator = createUpdateCoordinator(
    {
      runtime: () => state.runtime,
      async check() {
        state.calls.push('check');
        return state.checked ?? manifest;
      },
      async fetch() {
        state.calls.push('fetch');
        return state.downloaded ?? manifest;
      },
      async reload() {
        state.calls.push('reload');
        await state.reload?.();
      },
    },
    {
      getActivity: () => state.activity,
      flushLocalWrites: async () => {
        state.calls.push('flush');
      },
      onStatus: (status) => state.onStatus?.(status),
    },
  );
  return { state, coordinator };
}

test('missing or reserved manifest identity fails before download', async () => {
  for (const id of [null, '', '  ', 'embedded']) {
    const { state, coordinator } = setup({ checked: { ...manifest, id } });
    assert.equal((await coordinator.checkAndStage()).state, 'failed');
    assert.deepEqual(state.calls, ['check']);
  }
});

test('a different downloaded identity or rollback cannot trigger a manual reload', async () => {
  for (const downloaded of [
    { ...manifest, id: 'update-2' },
    { ...manifest, id: 'embedded', rollback: true },
  ]) {
    const { state, coordinator } = setup({ downloaded });
    assert.equal((await coordinator.checkAndStage()).state, 'failed');
    await coordinator.activateWhenSafe();
    assert.deepEqual(state.calls, ['check', 'fetch']);
  }
});

test('successful reload request is not repeated by later periodic or manual checks', async () => {
  const { state, coordinator } = setup();
  assert.equal((await coordinator.checkAndStage()).state, 'ready');
  await coordinator.activateWhenSafe();
  await coordinator.checkAndStage(true);
  await coordinator.activateWhenSafe();
  assert.deepEqual(state.calls, ['check', 'fetch', 'flush', 'reload']);
  assert.equal(coordinator.getStatus().state, 'activating');
});

test('a rejected reload allows another safe activation attempt', async () => {
  const { state, coordinator } = setup({
    reload: async () => {
      throw Error('OS refused reload');
    },
  });
  await coordinator.checkAndStage();
  assert.equal((await coordinator.activateWhenSafe()).state, 'failed');
  state.reload = undefined;
  assert.equal((await coordinator.activateWhenSafe()).state, 'activating');
  assert.deepEqual(state.calls, [
    'check',
    'fetch',
    'flush',
    'reload',
    'flush',
    'reload',
  ]);
});

test('a transaction started by an activation observer blocks reload', async () => {
  const { state, coordinator } = setup();
  await coordinator.checkAndStage();
  state.onStatus = (status) => {
    if (status.state === 'activating') state.activity.activeTransaction = true;
  };
  assert.equal((await coordinator.activateWhenSafe()).state, 'deferred');
  assert.deepEqual(state.calls, ['check', 'fetch', 'flush']);
});
