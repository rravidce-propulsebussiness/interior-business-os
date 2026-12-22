import { createRecentCache } from '../app/dashboard/whatsapp/recent-cache';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { ringUntil } from '../app/dashboard/whatsapp/alert-audio';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('rings immediately and stops on cleanup or offer expiry', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const ring = vi.fn();
  const stop = ringUntil(Date.now() + 60000, ring);
  vi.advanceTimersByTime(2500);
  expect(ring).toHaveBeenCalledTimes(2);
  stop();
  vi.advanceTimersByTime(10000);
  expect(ring).toHaveBeenCalledTimes(2);
  ringUntil(Date.now() + 5000, ring);
  vi.advanceTimersByTime(10000);
  expect(ring).toHaveBeenCalledTimes(4);
  ringUntil(Date.now() - 1, ring);
  expect(ring).toHaveBeenCalledTimes(4);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ['message', 'chats', 'open'],
  ['call', 'calling', 'answer'],
])('routes a %s push to the right tab', async (kind, tab, action) => {
  const showNotification = vi.fn();
  const openWindow = vi.fn();
  const handlers = new Map<string, (event: unknown) => void>();
  const origin = 'https://example.org';
  runInNewContext(
    readFileSync(
      new URL('../../public/whatsapp-call-sw.js', import.meta.url),
      'utf8',
    ),
    {
      URL,
      URLSearchParams,
      AbortController,
      setTimeout,
      clearTimeout,
      fetch: async () => ({
        ok: true,
        json: async () => ({ title: 'Alex', body: 'Hello', contactId: 'abc' }),
      }),
      self: {
        addEventListener: handlers.set.bind(handlers),
        registration: { showNotification },
        location: { origin },
        clients: { matchAll: async () => [], openWindow },
      },
    },
  );
  const url = '/dashboard/whatsapp?tab=' + tab;
  const waitUntil = vi.fn();
  handlers.get('push')!({
    data: {
      json: () => ({ title: kind, tag: 'whatsapp-' + kind + '-123', url }),
    },
    waitUntil,
  });
  await Promise.all(waitUntil.mock.calls.map(([promise]) => promise));
  const options = showNotification.mock.calls[0]?.[1];
  expect(showNotification.mock.calls[0]?.[0]).toBe('Alex');
  expect(options.actions[0].action).toBe(action);
  expect(options.requireInteraction).toBe(kind === 'call');
  expect(options.silent).toBe(false);
  handlers.get('notificationclick')!({
    action,
    notification: { close: vi.fn(), data: options.data },
    waitUntil,
  });
  await waitUntil.mock.calls.at(-1)?.[0];
  expect(openWindow).toHaveBeenCalledWith(
    origin + url + (kind === 'message' ? '&contactId=abc' : ''),
  );
});

it.each([401, 403, 404, 500, 200, 0])(
  'suppresses an unverified browser push (%s)',
  async (status) => {
    const handlers = new Map<string, (event: unknown) => void>();
    const showNotification = vi.fn();
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const close = vi.fn();
    runInNewContext(
      readFileSync(
        new URL('../../public/whatsapp-call-sw.js', import.meta.url),
        'utf8',
      ),
      {
        URL,
        URLSearchParams,
        AbortController,
        setTimeout,
        clearTimeout,
        fetch: async () => {
          if (!status) throw new Error('Network unavailable');
          return {
            status,
            ok: status === 200,
            redirected: status === 200,
            json: async () => ({ title: 'private', body: 'private' }),
          };
        },
        self: {
          addEventListener: handlers.set.bind(handlers),
          location: { origin: 'https://example.org' },
          registration: {
            showNotification,
            getNotifications: async () => [{ close }],
            pushManager: {
              getSubscription: async () => ({ unsubscribe }),
            },
          },
        },
      },
    );
    const waitUntil = vi.fn();
    handlers.get('push')!({
      data: {
        json: () => ({
          title: 'Generic message',
          tag: 'whatsapp-message-1',
          url: '/dashboard/whatsapp?tab=chats',
        }),
      },
      waitUntil,
    });
    await Promise.all(waitUntil.mock.calls.map(([promise]) => promise));
    expect(showNotification).not.toHaveBeenCalled();
    if (status === 401 || status === 403) {
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
    }
  },
);

it('keeps Android permission setup out of the dashboard banner', () => {
  const source = readFileSync(
    new URL('../app/dashboard/whatsapp-alerts.tsx', import.meta.url),
    'utf8',
  );
  expect(source).toContain(
    'if (hasAndroidBridge() || !setup.issue) return null;',
  );
  expect(source).not.toContain('inlineWarning');
  expect(source).toContain("'android-call-setup-completed'");
});

it('isolates recent chats, evicts older threads and expires inactive data', () => {
  vi.useFakeTimers();
  const cache = createRecentCache<string>(2);
  cache.save('owner-a:company-a:inbox', 'first');
  expect(cache.read('owner-b:company-a:inbox')).toBeUndefined();
  cache.save('owner-a:company-b:inbox', 'second');
  cache.save('owner-a:company-b:thread', 'third');
  expect(cache.read('owner-a:company-a:inbox')).toBeUndefined();
  expect(cache.read('owner-a:company-b:thread')).toBe('third');
  vi.advanceTimersByTime(300000);
  expect(cache.read('owner-a:company-b:thread')).toBeUndefined();
});
