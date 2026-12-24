import { afterEach, describe, expect, it, vi } from 'vitest';
import { optionalRead } from './optional-read';

afterEach(() => vi.useRealTimers());

describe('optional dashboard reads', () => {
  it('returns available data without delay', async () => {
    await expect(optionalRead(Promise.resolve('ok'), 100)).resolves.toBe('ok');
  });

  it('does not fail the dashboard when an optional provider rejects', async () => {
    const failingRead = Promise.reject(
      new Error('Optional service unavailable'),
    );
    await expect(optionalRead(failingRead, 100)).resolves.toBeNull();
  });

  it('ends a stalled optional read without waiting indefinitely', async () => {
    vi.useFakeTimers();
    const value = optionalRead(new Promise<string>(() => {}), 25);
    await vi.advanceTimersByTimeAsync(25);
    await expect(value).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves a late successful answer only for its original request', async () => {
    vi.useFakeTimers();
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const value = optionalRead(pending, 25);
    await vi.advanceTimersByTimeAsync(25);
    await expect(value).resolves.toBeNull();
    finish('too late');
    await Promise.resolve();
    const fresh = await optionalRead(Promise.resolve('fresh'), 25);
    expect(fresh).toBe('fresh');
  });
});
