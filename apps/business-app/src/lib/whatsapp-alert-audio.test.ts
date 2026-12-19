import { vi, it, expect, afterEach } from 'vitest';
import { ringUntil } from '../app/dashboard/whatsapp/alert-audio';
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('rings immediately, repeats until expiry and stops when answered', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const ring = vi.fn();
  ringUntil(Date.now() + 5000, ring);
  expect(ring).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(10000);
  expect(ring).toHaveBeenCalledTimes(2);
  const stop = ringUntil(Date.now() + 60000, ring);
  stop();
  vi.advanceTimersByTime(70000);
  expect(ring).toHaveBeenCalledTimes(3);
  ringUntil(Date.now() - 1, ring);
  expect(ring).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});
