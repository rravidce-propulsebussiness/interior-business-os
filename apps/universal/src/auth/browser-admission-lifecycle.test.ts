import { describe, expect, it, vi } from 'vitest';
import { createBrowserAdmissionLifecycle } from './browser-admission-lifecycle';

function port() {
  const handlers = new Map<string, Set<() => void>>();
  return {
    addEventListener(event: string, listener: () => void) {
      const group = handlers.get(event) ?? new Set<() => void>();
      handlers.set(event, group);
      group.add(listener);
    },
    removeEventListener(event: string, listener: () => void) {
      handlers.get(event)?.delete(listener);
    },
    emit(event: string) {
      for (const callback of [...(handlers.get(event) ?? [])]) callback();
    },
    count: () =>
      [...handlers.values()].reduce((sum, group) => sum + group.size, 0),
  };
}
function fixture() {
  let focused = true;
  const document = {
    ...port(),
    visibilityState: 'visible',
    hasFocus: () => focused,
  };
  const window = port();
  const lifecycle = createBrowserAdmissionLifecycle(document, window);
  return {
    document,
    window,
    lifecycle,
    setFocused: (value: boolean) => {
      focused = value;
    },
  };
}
describe('browser foreground admission boundary', () => {
  it('requires both visibility and actual window focus, including before an observer subscribes', () => {
    const f = fixture();
    expect(f.lifecycle.isForeground()).toBe(true);
    f.window.emit('blur');
    expect(f.lifecycle.isForeground()).toBe(false);
    f.window.emit('focus');
    f.setFocused(false);
    expect(f.lifecycle.isForeground()).toBe(false);
    f.setFocused(true);
    f.document.visibilityState = 'hidden';
    expect(f.lifecycle.isForeground()).toBe(false);
    f.lifecycle.dispose();
  });
  it.each([
    ['freeze', 'resume', 'document'],
    ['pagehide', 'pageshow', 'window'],
  ] as const)(
    'blocks a still-visible page after %s until %s and notifies both transitions',
    (hide, show, target) => {
      const f = fixture();
      const callback = vi.fn();
      f.lifecycle.subscribe(callback);
      f[target].emit(hide);
      expect(f.lifecycle.isForeground()).toBe(false);
      f[target].emit(show);
      expect(f.lifecycle.isForeground()).toBe(true);
      expect(callback).toHaveBeenCalledTimes(2);
      f.lifecycle.dispose();
    },
  );
  it('removes every listener on disposal and cannot be reopened', () => {
    const f = fixture();
    f.lifecycle.dispose();
    expect(f.document.count() + f.window.count()).toBe(0);
    expect(f.lifecycle.isForeground()).toBe(false);
    f.window.emit('focus');
    expect(f.lifecycle.isForeground()).toBe(false);
  });
});
