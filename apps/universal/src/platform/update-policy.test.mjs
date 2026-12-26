import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createUpdateCoordinator,
  updateConfigurationProblem,
} from './update-policy.ts';

const runtime = {
  enabled: true,
  url: 'https://updates.example.invalid/project',
  runtimeVersion: 'runtime-3',
  channel: 'production',
  signingCertificateConfigured: true,
  signingKeyId: 'production',
  antiBrickingEnabled: true,
  automaticNativeChecksDisabled: true,
};
const available = {
  available: true,
  rollback: false,
  runtimeVersion: 'runtime-3',
  id: 'update-1',
};
function fixture(overrides = {}) {
  const state = {
    activity: {
      activeCall: false,
      activeTransaction: false,
      dirtyForms: false,
    },
    runtime: { ...runtime },
    calls: [],
    clock: 1000,
    ...overrides,
  };
  const coordinator = createUpdateCoordinator(
    {
      runtime: () => state.runtime,
      async check() {
        state.calls.push('check');
        return (await state.check?.()) ?? available;
      },
      async fetch() {
        state.calls.push('fetch');
        return (await state.fetch?.()) ?? available;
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
        await state.flush?.();
      },
      now: () => state.clock,
      onStatus: (status) => state.observe?.(status),
    },
  );
  return { state, coordinator };
}
test('unconfigured, unsigned and insecure releases perform no update network calls', async () => {
  for (const patch of [
    { enabled: false },
    { url: null },
    { url: 'http://example.invalid' },
    { signingCertificateConfigured: false },
    { signingKeyId: null },
    { runtimeVersion: null },
    { channel: null },
    { antiBrickingEnabled: false },
    { automaticNativeChecksDisabled: false },
  ]) {
    const { state, coordinator } = fixture({
      runtime: { ...runtime, ...patch },
    });
    assert.equal((await coordinator.checkAndStage()).state, 'unconfigured');
    assert.deepEqual(state.calls, []);
    assert.ok(updateConfigurationProblem(state.runtime));
  }
});
test('calls, financial transactions and unfinished forms each defer checks', async () => {
  for (const busy of ['activeCall', 'activeTransaction', 'dirtyForms']) {
    const { state, coordinator } = fixture();
    state.activity[busy] = true;
    assert.equal((await coordinator.checkAndStage()).state, 'deferred');
    assert.deepEqual(state.calls, []);
  }
});
test('native-compatible updates flush local work before safe reload', async () => {
  const { state, coordinator } = fixture();
  assert.equal((await coordinator.checkAndStage()).state, 'ready');
  assert.equal((await coordinator.activateWhenSafe()).state, 'activating');
  assert.deepEqual(state.calls, ['check', 'fetch', 'flush', 'reload']);
});
test('incompatible manifests never download or activate', async () => {
  const { state, coordinator } = fixture({
    check: () => ({ ...available, runtimeVersion: 'different-native-code' }),
  });
  assert.equal((await coordinator.checkAndStage()).state, 'failed');
  await coordinator.activateWhenSafe();
  assert.deepEqual(state.calls, ['check']);
});
test('a call starting during check defers download', async () => {
  const { state, coordinator } = fixture();
  state.check = () => {
    state.activity.activeCall = true;
    return available;
  };
  assert.equal((await coordinator.checkAndStage()).state, 'deferred');
  assert.deepEqual(state.calls, ['check']);
});
test('a form becoming dirty during download keeps the staged update for later', async () => {
  const { state, coordinator } = fixture();
  state.fetch = () => {
    state.activity.dirtyForms = true;
    return available;
  };
  assert.equal((await coordinator.checkAndStage()).state, 'deferred');
  assert.equal((await coordinator.activateWhenSafe()).state, 'deferred');
  assert.deepEqual(state.calls, ['check', 'fetch']);
  state.activity.dirtyForms = false;
  await coordinator.activateWhenSafe();
  assert.deepEqual(state.calls, ['check', 'fetch', 'flush', 'reload']);
});
test('failed persistence or new transaction during flushing prevents reload', async () => {
  for (const failure of ['throw', 'transaction']) {
    const { state, coordinator } = fixture();
    await coordinator.checkAndStage();
    state.flush = () => {
      if (failure === 'throw') throw new Error('disk full');
      state.activity.activeTransaction = true;
    };
    await coordinator.activateWhenSafe();
    assert.equal(state.calls.includes('reload'), false);
  }
});
test('concurrent lifecycle checks are deduplicated and ordinary checks are throttled', async () => {
  const { state, coordinator } = fixture({
    check: () => ({ ...available, available: false }),
  });
  await Promise.all([coordinator.checkAndStage(), coordinator.checkAndStage()]);
  await coordinator.checkAndStage();
  assert.deepEqual(state.calls, ['check']);
  state.clock += 3_600_000;
  await coordinator.checkAndStage();
  assert.deepEqual(state.calls, ['check', 'check']);
});
test('stopping during a check prevents download and future activation', async () => {
  const { state, coordinator } = fixture();
  state.check = () => {
    coordinator.stop();
    return available;
  };
  assert.equal((await coordinator.checkAndStage()).state, 'stopped');
  assert.equal((await coordinator.activateWhenSafe()).state, 'stopped');
  assert.deepEqual(state.calls, ['check']);
});
test('configured embedded rollback uses the same activity and persistence gates', async () => {
  const rollback = {
    ...available,
    available: false,
    rollback: true,
    id: 'embedded',
  };
  const { state, coordinator } = fixture({
    check: () => rollback,
    fetch: () => rollback,
  });
  assert.equal((await coordinator.checkAndStage()).state, 'ready');
  await coordinator.activateWhenSafe();
  assert.deepEqual(state.calls, ['check', 'fetch', 'flush', 'reload']);
});

test('an interrupted check resumes at the next safe poll', async () => {
  const { state, coordinator } = fixture();
  state.check = () => {
    state.activity.activeCall = true;
    return available;
  };
  assert.equal((await coordinator.checkAndStage()).state, 'deferred');
  state.check = undefined;
  assert.equal((await coordinator.checkAndStage()).state, 'deferred');
  state.activity.activeCall = false;
  assert.equal((await coordinator.checkAndStage()).state, 'ready');
  assert.deepEqual(state.calls, ['check', 'check', 'fetch']);
});

test('a corrected device clock starts a new throttle interval', async () => {
  const { state, coordinator } = fixture({
    check: () => ({ ...available, available: false }),
  });
  await coordinator.checkAndStage();
  state.clock = 500;
  await coordinator.checkAndStage();
  await coordinator.checkAndStage();
  assert.deepEqual(state.calls, ['check', 'check']);
});

test('observer retirement prevents dispatch at either network boundary', async () => {
  for (const boundary of ['checking', 'downloading']) {
    const { state, coordinator } = fixture();
    state.observe = ({ state: phase }) => {
      if (phase === boundary || phase === 'stopped') coordinator.stop();
    };
    assert.equal((await coordinator.checkAndStage()).state, 'stopped');
    assert.deepEqual(state.calls, boundary === 'checking' ? [] : ['check']);
  }
});

test('reentrant status observers cannot start duplicate update work', async () => {
  const { state, coordinator } = fixture();
  let nested;
  state.observe = ({ state: phase }) => {
    if (phase === 'checking') nested = coordinator.checkAndStage(true);
  };
  const request = coordinator.checkAndStage();
  await request;
  assert.equal(nested, request);
  assert.deepEqual(state.calls, ['check', 'fetch']);
  state.flush = () => {
    nested = coordinator.activateWhenSafe();
  };
  const activation = coordinator.activateWhenSafe();
  await activation;
  assert.equal(nested, activation);
  assert.deepEqual(state.calls, ['check', 'fetch', 'flush', 'reload']);
});
