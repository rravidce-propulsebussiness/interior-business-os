(() => {
  if (window !== window.top || window.__businessOffline) return;
  window.__businessOffline = true;
  // Android validates Internet access separately from navigator.onLine.
  // An unvalidated Wi-Fi connection can still report onLine=true.
  let validated;
  let dirty = false;
  const online = () => validated !== false && navigator.onLine;
  window.__businessNetwork = (value) => {
    validated = value === true;
  };
  window.__businessRefresh = (url) => {
    if (
      !online() ||
      dirty ||
      location.href !== url ||
      document.visibilityState !== 'visible' ||
      !/^\/dashboard(?:\/|$)/.test(location.pathname) ||
      location.pathname.startsWith('/dashboard/whatsapp') ||
      document.querySelector(
        'input:focus, textarea:focus, select:focus, [contenteditable]:focus, dialog[open], [role="dialog"], details[open], [aria-busy="true"]',
      )
    )
      return;
    location.reload();
  };

  let generation = 0;
  const changed = () => {
    generation++;
    dirty = true;
  };
  document.addEventListener('input', changed, true);
  document.addEventListener('change', changed, true);
  document.addEventListener('submit', changed, true);
  const records = window.BusinessRecordQueue;
  if (records) {
    const waiting = new Map();
    const page = crypto.randomUUID();
    let sequence = 0;
    records.onmessage = (event) => {
      const result = JSON.parse(event.data);
      waiting.get(result.id)?.(result);
    };
    window.businessPhoneOffline = () => !online();
    window.businessPhoneEdit = (change) => {
      if (online()) return null;
      const atSave = generation;
      const id = page + '-' + ++sequence;
      return new Promise((resolve) => {
        const finish = (result) => {
          if (result.queued && generation === atSave) dirty = false;
          clearTimeout(timer);
          waiting.delete(id);
          resolve(result);
        };
        const timer = setTimeout(
          () => finish({ queued: false, reason: 'unknown' }),
          10000,
        );
        waiting.set(id, finish);
        try {
          records.postMessage(JSON.stringify({ ...change, id }));
        } catch {
          finish({ queued: false });
        }
      });
    };
  }
  // Next's client router normally asks the server for a new component tree.
  // While disconnected use the saved document at the same URL instead.
  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const doc = event.target.closest?.('a.wa-doc-card');
      if (doc && bridge) {
        const url = new URL(doc.href, location.href);
        const media = url.searchParams.get('mediaId') || '';
        if (
          url.origin === location.origin &&
          url.pathname === '/api/whatsapp/media' &&
          /^phone-[a-f0-9-]{36}$/i.test(media)
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          bridge.postMessage(
            JSON.stringify({
              action: 'document',
              line: url.searchParams.get('connectionId'),
              message: media.slice(6),
            }),
          );
          return;
        }
      }
      if (online()) return;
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
      online() ||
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
