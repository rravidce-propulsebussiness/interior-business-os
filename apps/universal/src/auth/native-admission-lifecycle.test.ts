import { describe, expect, it, vi } from 'vitest';
import { createNativeAdmissionLifecycle } from './native-admission-lifecycle';

function fixture(android: boolean, initial: string | null = 'active') {
  let currentState = initial;
  const handlers = new Map<string, Set<() => void>>();
  const addEventListener = vi.fn((event: string, listener: () => void) => {
    const group = handlers.get(event) ?? new Set<() => void>();
    handlers.set(event, group);
    group.add(listener);
    return { remove: () => group.delete(listener) };
  });
  const lifecycle = createNativeAdmissionLifecycle(
    {
      get currentState() {
        return currentState;
      },
      addEventListener,
    },
    android,
  );
  return {
    lifecycle,
    addEventListener,
    emit(event: string, state?: string) {
      if (state) currentState = state;
      for (const callback of [...(handlers.get(event) ?? [])]) callback();
    },
    remaining: () =>
      [...handlers.values()].reduce((sum, group) => sum + group.size, 0),
  };
}

describe('native foreground admission boundary', () => {
  it('keeps Android blur closed even while AppState remains active', () => {
    const f = fixture(true);
    const listener = vi.fn();
    f.lifecycle.subscribe(listener);
    expect(f.lifecycle.isForeground()).toBe(true);
    f.emit('blur');
    expect(f.lifecycle.isForeground()).toBe(false);
    f.emit('change', 'active');
    expect(f.lifecycle.isForeground()).toBe(false);
    f.emit('focus');
    expect(f.lifecycle.isForeground()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);
    f.lifecycle.dispose();
  });
  it('tracks blur before any admission observer subscribes', () => {
    const f = fixture(true);
    f.emit('blur');
    const stop = f.lifecycle.subscribe(() => {});
    expect(f.lifecycle.isForeground()).toBe(false);
    stop();
    f.emit('focus');
    f.emit('change', 'background');
    expect(f.lifecycle.isForeground()).toBe(false);
    f.lifecycle.dispose();
  });
  it('does not subscribe iOS to unsupported focus and blur events', () => {
    const f = fixture(false, null);
    expect(f.addEventListener.mock.calls.map(([event]) => event)).toEqual([
      'change',
    ]);
    expect(f.lifecycle.isForeground()).toBe(false);
    f.emit('change', 'active');
    expect(f.lifecycle.isForeground()).toBe(true);
    f.emit('change', 'inactive');
    expect(f.lifecycle.isForeground()).toBe(false);
    f.lifecycle.dispose();
  });
  it('notifies every owner and permanently closes when disposed', () => {
    const f = fixture(true);
    f.lifecycle.subscribe(() => {
      throw new Error('observer');
    });
    const second = vi.fn();
    f.lifecycle.subscribe(second);
    f.emit('blur');
    expect(second).toHaveBeenCalledOnce();
    f.lifecycle.dispose();
    expect(f.remaining()).toBe(0);
    expect(f.lifecycle.isForeground()).toBe(false);
    const late = vi.fn();
    f.lifecycle.subscribe(late);
    expect(late).toHaveBeenCalledOnce();
    f.lifecycle.dispose();
  });
});
