(() => {
  if (window !== window.top || window.__businessOffline) return;
  window.__businessOffline = true;
  // Next's client router normally asks the server for a new component tree.
  // While disconnected use the saved document at the same URL instead.
  document.addEventListener(
    'click',
    (event) => {
      if (navigator.onLine || event.defaultPrevented || event.button !== 0)
        return;
      const anchor = event.target.closest?.('a[href]');
      if (
        !anchor ||
        anchor.hasAttribute('download') ||
        anchor.target === '_blank'
      )
        return;
      const url = new URL(anchor.href, location.href);
      if (
        url.origin !== location.origin ||
        !/^\/dashboard(?:\/|$)/.test(url.pathname)
      )
        return;
      if (
        url.hash &&
        url.pathname === location.pathname &&
        url.search === location.search
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      location.assign(url.href);
    },
    true,
  );
  const bridge = window.BusinessPhoneQueue;
  if (!bridge) return;
  let serial = 0;
  const waiting = new Map();
  bridge.onmessage = (e) => {
    const result = JSON.parse(e.data);
    waiting.get(result.id)?.(result);
    waiting.delete(result.id);
  };
  const network = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const fallback = () => network(input, options);
    if (
      navigator.onLine ||
      location.pathname.replace(/\/$/, '') !== '/dashboard/whatsapp' ||
      options?.method !== 'POST' ||
      typeof options.body !== 'string' ||
      typeof input !== 'string'
    )
      return fallback();
    const url = new URL(input, location.href);
    if (
      url.origin !== location.origin ||
      url.pathname !== '/api/whatsapp/messages'
    )
      return fallback();
    let payload;
    try {
      payload = JSON.parse(options.body);
    } catch {
      return fallback();
    }
    if (payload?.messageType !== 'text') return fallback();
    const id = String(++serial);
    return new Promise((resolve, reject) => {
      waiting.set(id, (result) => {
        if (!result.queued)
          reject(new Error('Could not save this message on the phone.'));
        else
          resolve(
            new Response(JSON.stringify({ queued: true }), {
              status: 202,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
      });
      bridge.postMessage(JSON.stringify({ id, payload }));
    });
  };
})();
