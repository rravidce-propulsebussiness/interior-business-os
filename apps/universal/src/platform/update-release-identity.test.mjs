import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpdateCoordinator } from './update-policy.ts';

const manifest = {
  available: true,
  rollback: false,
  id: 'update-1',
  runtimeVersion: 'runtime-3',
};
function fixture() {
  const runtime = {
    enabled: true,
    url: 'https://updates.example.test/project',
    runtimeVersion: 'runtime-3',
    channel: 'production',
    signingCertificateConfigured: true,
    signingKeyId: 'fixture',
    signingCertificateSha256: 'a'.repeat(64),
    antiBrickingEnabled: true,
    automaticNativeChecksDisabled: true,
  };
  const state = { runtime, calls: [], manifest };
  const coordinator = createUpdateCoordinator(
    {
      runtime: () => state.runtime,
      async check() {
        state.calls.push('check');
        await state.onCheck?.();
        return state.manifest;
      },
      async fetch() {
        state.calls.push('fetch');
        await state.onFetch?.();
        return state.manifest;
      },
      async reload() {
        state.calls.push('reload');
      },
    },
    {
      getActivity: () => ({
        activeCall: false,
        activeTransaction: false,
        dirtyForms: false,
      }),
      flushLocalWrites: async () => {
        state.calls.push('flush');
        await state.onFlush?.();
      },
      now: () => 1000,
      onStatus: (status) => state.onStatus?.(status),
    },
  );
  return { state, coordinator };
}

test('release endpoint, channel, key or certificate changes invalidate a staged update', async () => {
  for (const patch of [
    { url: 'https://other.example.test/project' },
    { channel: 'staging' },
    { signingKeyId: 'new-key' },
    { signingCertificateSha256: 'b'.repeat(64) },
    { enabled: false },
  ]) {
    const { state, coordinator } = fixture();
    assert.equal((await coordinator.checkAndStage()).state, 'ready');
    Object.assign(state.runtime, patch);
    assert.equal((await coordinator.activateWhenSafe()).state, 'failed');
    assert.deepEqual(state.calls, ['check', 'fetch']);
    if (!state.runtime.enabled) state.runtime.enabled = true;
    assert.equal((await coordinator.checkAndStage()).state, 'ready');
    await coordinator.activateWhenSafe();
    assert.deepEqual(state.calls, [
      'check',
      'fetch',
      'check',
      'fetch',
      'flush',
      'reload',
    ]);
  }
});

test('release identity changes during checking prevent download and reset throttling', async () => {
  const { state, coordinator } = fixture();
  state.onCheck = () => {
    state.runtime.channel = 'staging';
  };
  assert.equal((await coordinator.checkAndStage()).state, 'failed');
  assert.deepEqual(state.calls, ['check']);
  state.onCheck = undefined;
  assert.equal((await coordinator.checkAndStage()).state, 'ready');
  assert.deepEqual(state.calls, ['check', 'check', 'fetch']);
});

test('release identity changes during download prevent staging or reload', async () => {
  const { state, coordinator } = fixture();
  state.onFetch = () => {
    state.runtime.signingKeyId = 'new-key';
  };
  assert.equal((await coordinator.checkAndStage()).state, 'failed');
  await coordinator.activateWhenSafe();
  assert.deepEqual(state.calls, ['check', 'fetch']);
});

test('changes during local persistence or activation observation prevent reload', async () => {
  for (const boundary of ['flush', 'observer']) {
    const { state, coordinator } = fixture();
    await coordinator.checkAndStage();
    const change = () => {
      state.runtime.url = 'https://other.example.test/project';
    };
    if (boundary === 'flush') state.onFlush = change;
    else
      state.onStatus = ({ state: phase }) => {
        if (phase === 'activating') change();
      };
    assert.equal((await coordinator.activateWhenSafe()).state, 'failed');
    assert.deepEqual(state.calls, ['check', 'fetch', 'flush']);
  }
});

test('a new release configuration bypasses a previous no-update throttle', async () => {
  const { state, coordinator } = fixture();
  state.manifest = { ...manifest, available: false };
  assert.equal((await coordinator.checkAndStage()).state, 'current');
  await coordinator.checkAndStage();
  assert.deepEqual(state.calls, ['check']);
  state.runtime.channel = 'staging';
  state.manifest = manifest;
  assert.equal((await coordinator.checkAndStage()).state, 'ready');
  assert.deepEqual(state.calls, ['check', 'check', 'fetch']);
});

test('status observers cannot dispatch after changing release configuration', async () => {
  for (const boundary of ['checking', 'downloading']) {
    const { state, coordinator } = fixture();
    state.onStatus = ({ state: phase }) => {
      if (phase === boundary) state.runtime.channel = 'staging';
    };
    assert.equal((await coordinator.checkAndStage()).state, 'failed');
    assert.deepEqual(state.calls, boundary === 'checking' ? [] : ['check']);
  }
});
