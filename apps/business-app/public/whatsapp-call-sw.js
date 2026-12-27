self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  if (!data || typeof data !== 'object' || !data.title) return;
  const call = !String(data.tag).startsWith('whatsapp-message-');
  event.waitUntil(
    (async () => {
      const url = new URL(
        data.url || '/dashboard/whatsapp?tab=calling',
        self.location.origin,
      );
      if (
        url.origin !== self.location.origin ||
        url.pathname !== '/dashboard/whatsapp'
      )
        return;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), call ? 1800 : 4500);
      try {
        const query = new URLSearchParams({
          kind: call ? 'call' : 'message',
          connectionId: url.searchParams.get('connectionId') || '',
          eventId: String(data.eventId || ''),
        });
        const result = await fetch(
          '/api/whatsapp/notification-preview?' + query,
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          },
        );
        // A signed-out browser must never display the generic fallback.
        // Redirects, missing events and network failures are not authorization.
        if (result.status === 401 || result.status === 403) {
          const subscription = await self.registration.pushManager
            .getSubscription()
            .catch(() => null);
          await subscription?.unsubscribe().catch(() => undefined);
          for (const notification of await self.registration.getNotifications())
            notification.close();
          return;
        }
        if (!result.ok || result.redirected) return;
        const preview = await result.json();
        if (!preview.title || !preview.body) return;
        data.title = preview.title;
        data.body = preview.body;
        if (!call && preview.contactId)
          url.searchParams.set('contactId', preview.contactId);
        if (call) {
          const windows = await self.clients.matchAll({
            type: 'window',
            includeUncontrolled: true,
          });
          for (const client of windows)
            client.postMessage({ type: 'whatsapp-call-check' });
        }
      } catch {
        return;
      } finally {
        clearTimeout(timeout);
      }
      return self.registration.showNotification(String(data.title), {
        body: String(data.body || 'A customer is calling.'),
        icon: String(data.icon || '/icon.svg'),
        badge: String(data.badge || '/icon.svg'),
        tag: String(data.tag || 'whatsapp-call'),
        renotify: true,
        requireInteraction: call,
        silent: false,
        timestamp: Date.now(),
        vibrate: [250, 120, 250, 120, 400],
        data: {
          url: url.href,
          eventId: String(data.eventId || ''),
        },
        actions: [
          call
            ? { action: 'answer', title: 'Answer in Business OS' }
            : { action: 'open', title: 'Reply in Business OS' },
          { action: 'dismiss', title: 'Dismiss' },
        ],
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const url = new URL(
    event.notification.data?.url || '/dashboard/whatsapp?tab=calling',
    self.location.origin,
  ).href;
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windows) => {
        const existing = windows.find((client) =>
          client.url.startsWith(self.location.origin),
        );
        if (existing) {
          return existing.navigate(url).then((client) => client?.focus());
        }
        return self.clients.openWindow(url);
      }),
  );
});
