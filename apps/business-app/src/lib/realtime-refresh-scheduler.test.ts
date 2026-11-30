import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRealtimeRefreshScheduler } from './realtime-refresh-scheduler';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('uses four-second fallback only until a connection is subscribed', () => {
  const refresh = vi.fn();
  const s = createRealtimeRefreshScheduler({
    refresh,
    visible: () => true,
    fallbackMs: 4000,
    debounceMs: 80,
    refreshWhenHidden: false,
  });
  vi.advanceTimersByTime(4080);
  expect(refresh).toHaveBeenCalledTimes(1);
  s.status('SUBSCRIBED');
  vi.advanceTimersByTime(80);
  expect(refresh).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(40000);
  expect(refresh).toHaveBeenCalledTimes(2);
  s.status('CHANNEL_ERROR');
  vi.advanceTimersByTime(5000);
  expect(refresh.mock.calls.length).toBeGreaterThan(2);
  s.stop();
  const count = refresh.mock.calls.length;
  vi.advanceTimersByTime(40000);
  expect(refresh).toHaveBeenCalledTimes(count);
});

it('coalesces events without losing wake/reconnect reconciliation', () => {
  const refresh = vi.fn();
  let visible = false;
  const s = createRealtimeRefreshScheduler({
    refresh,
    visible: () => visible,
    fallbackMs: 4000,
    debounceMs: 80,
    refreshWhenHidden: false,
  });
  s.status('SUBSCRIBED');
  s.schedule();
  vi.advanceTimersByTime(10000);
  expect(refresh).not.toHaveBeenCalled();
  visible = true;
  s.resume();
  s.schedule();
  s.schedule();
  vi.advanceTimersByTime(80);
  expect(refresh).toHaveBeenCalledTimes(1);
  s.schedule();
  vi.advanceTimersByTime(80);
  expect(refresh).toHaveBeenCalledTimes(2);
  s.stop();
});
