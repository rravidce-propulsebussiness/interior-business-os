import assert from 'node:assert/strict';
import test from 'node:test';
import { startUpdatePolling } from './update-scheduler.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));
function setup(overrides = {}) {
  const state = {
    enabled: true,
    foreground: true,
    online: true,
    calls: [],
    ...overrides,
  };
  let tick, resume;
  const coordinator = {
    getConfiguration: () => ({ enabled: state.enabled }),
    async checkAndStage() {
      state.calls.push('check');
      await state.check?.();
    },
    async activateWhenSafe() {
      state.calls.push('activate');
    },
    stop() {
      state.calls.push('stop');
    },
  };
  const stop = startUpdatePolling(coordinator, {
    isForeground: () => state.foreground,
    async isConnected() {
      state.calls.push('network');
      return state.network ? await state.network() : state.online;
    },
    subscribeForeground(fn) {
      resume = fn;
      return () => state.calls.push('unsubscribe');
    },
    schedule(fn, interval) {
      tick = fn;
      assert.equal(interval, 60_000);
      return () => state.calls.push('cancel');
    },
  });
  return { state, stop, tick, resume };
}

test('disabled OTA never checks network or downloads', async () => {
  const { state, stop, tick, resume } = setup({ enabled: false });
  await settle();
  tick();
  resume();
  await settle();
  assert.deepEqual(state.calls, []);
  stop();
});

test('checks during continuous foreground operation and on resume', async () => {
  const { state, stop, tick, resume } = setup();
  await settle();
  tick();
  await settle();
  resume();
  await settle();
  assert.deepEqual(
    state.calls,
    Array.from({ length: 3 }, () => ['network', 'check', 'activate']).flat(),
  );
  stop();
});

test('background and offline work do not send update requests', async () => {
  const { state, stop, tick, resume } = setup({ foreground: false });
  await settle();
  tick();
  await settle();
  assert.deepEqual(state.calls, []);
  state.foreground = true;
  state.online = false;
  resume();
  await settle();
  assert.deepEqual(state.calls, ['network']);
  state.online = true;
  tick();
  await settle();
  assert.deepEqual(state.calls, ['network', 'network', 'check', 'activate']);
  stop();
});

test('overlapping timer and resume events share one in-flight poll', async () => {
  let release;
  const { state, stop, tick, resume } = setup({
    network: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  tick();
  resume();
  await settle();
  assert.deepEqual(state.calls, ['network']);
  release(true);
  await settle();
  assert.deepEqual(state.calls, ['network', 'check', 'activate']);
  stop();
});

test('disposal prevents late activation and removes both event sources', async () => {
  let release;
  const { state, stop, tick, resume } = setup({
    check: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  await settle();
  stop();
  stop();
  tick();
  resume();
  release();
  await settle();
  assert.deepEqual(state.calls, [
    'network',
    'check',
    'unsubscribe',
    'cancel',
    'stop',
  ]);
});

test('a background transition during network lookup prevents a check', async () => {
  let release;
  const { state, stop } = setup({
    network: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  state.foreground = false;
  release(true);
  await settle();
  assert.deepEqual(state.calls, ['network']);
  stop();
});

test('poll failure permits later attempts without interrupting work', async () => {
  const { state, stop, tick } = setup({
    network: async () => {
      throw Error('network unavailable');
    },
  });
  await settle();
  state.network = undefined;
  tick();
  await settle();
  assert.deepEqual(state.calls, ['network', 'network', 'check', 'activate']);
  stop();
});
