(() => {
  if (window !== window.top || window.__businessOffline) return;
  window.__businessOffline = true;
  // Older phone queues accept text but discard its parent message ID.
  window.businessQuotedReplies = true;
  window.businessComposerDrafts = true;
  // Android validates Internet access separately from navigator.onLine.
  // An unvalidated Wi-Fi connection can still report onLine=true.
  let validated;
  let dirty = false;
  const online = () => enabled && validated !== false && navigator.onLine;
  window.businessPhoneOffline = () => !online();
  window.__businessNetwork = (value) => {
    const previous = online();
    validated = value === true;
    if (previous !== online())
      window.dispatchEvent(
        new CustomEvent('business-network-changed', {
          detail: { online: online() },
        }),
      );
  };
  const settings = /^\/dashboard(?:\/|$)/.test(location.pathname)
    ? window.BusinessSyncSettings
    : null;
  let enabled = !settings;
  if (settings) {
    const browserPrint = window.print?.bind(window);
    window.print = () => {
      if (
        /^\/dashboard\/(execution\/cutlist|reports)(?:\/|$)/.test(
          location.pathname,
        )
      ) {
        settings.postMessage('print');
      } else browserPrint?.();
    };
    // Before the native handshake, never let navigator.onLine release an outbox.
    validated = false;
    let updateVersion = '',
      updateStage = '',
      availableVersion = '',
      updating = false;
    let paintedAction = '';
    const paintUpdates = (root, path) => {
      let button = document.getElementById('business-app-updates');
      if (
        !root ||
        path !== '/dashboard/settings' ||
        !updateVersion ||
        !availableVersion
      ) {
        button?.remove();
        return;
      }
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.id = 'business-app-updates';
        button.style.cssText =
          'display:block;margin:12px;padding:12px 18px;border:1px solid #88352b;background:#88352b;color:white;border-radius:12px;font-weight:600';
        root.append(button);
      }
      const label = updating
        ? updateStage || 'Checking / downloading update…'
        : 'Update available · ' + availableVersion;
      if (button.textContent !== label) button.textContent = label;
      button.disabled = updating;
      button.onclick = () => settings.postMessage('updates');
    };
    const paint = () => {
      const path = location.pathname.replace(/\/$/, '');
      const root = document.querySelector(
        'main.us-shell, main#main-content, main',
      );
      paintUpdates(root, path);
      const action =
        path === '/dashboard/settings'
          ? 'open'
          : (/^\/dashboard\/.+\/preview$/.test(path) ||
                /^\/dashboard\/(reports(?:\/|$)|billing\/gst-reports$)/.test(
                  path,
                )) &&
              !online()
            ? 'print'
            : '';
      let button = document.getElementById('business-phone-settings');
      if (!root || !action) {
        button?.remove();
        return;
      }
      if (button && paintedAction !== action) {
        button.remove();
        button = null;
      }
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.id = 'business-phone-settings';
        button.style.cssText =
          action === 'open'
            ? 'display:block;margin:12px 12px 20px;padding:10px 14px;border:1px solid #88352b33;background:white;color:#88352b;border-radius:10px;font-weight:600'
            : 'display:block;margin:12px;padding:12px 18px;border:1px solid #88352b33;background:#fff8f2;color:#88352b;border-radius:12px;font-weight:600';
        if (action === 'open') root.append(button);
        else root.prepend(button);
        paintedAction = action;
      }
      const label =
        action === 'print'
          ? 'Print / Save as PDF'
          : enabled
            ? 'Sync · On'
            : 'Sync · Off';
      if (button.textContent !== label) button.textContent = label;
      button.onclick = () => settings.postMessage(action);
    };
    window.__businessUpdate = (current, latest, busy, stage) => {
      updateStage = typeof stage === 'string' ? stage : '';
      updateVersion = typeof current === 'string' ? current : '';
      availableVersion = typeof latest === 'string' ? latest : '';
      updating = busy === true;
      paint();
    };
    window.__businessSync = (value, connected) => {
      if (!value) window.__businessNetwork(false);
      enabled = value === true;
      if (enabled) window.__businessNetwork(connected);
      paint();
    };
    new MutationObserver(paint).observe(document, {
      subtree: true,
      childList: true,
    });
    window.addEventListener('business-network-changed', paint);
    document.addEventListener('DOMContentLoaded', () =>
      settings.postMessage('status'),
    );
    settings.postMessage('status');
  }
  // A streamed page can mount the Next error boundary after Android
  // reported a successful HTTP load. Recover once, only while disconnected.
  if (window.BusinessSavedPage && typeof MutationObserver === 'function') {
    let recovered = false;
    const recover = () => {
      if (
        recovered ||
        online() ||
        !/^\/dashboard(?:\/|$)/.test(location.pathname) ||
        document.visibilityState !== 'visible'
      )
        return;
      const title = document.querySelector(
        'main.status-screen .status-card h1',
      );
      if (
        !['Unable to load this page', 'Connection interrupted'].includes(
          title?.textContent?.trim(),
        )
      )
        return;
      recovered = true;
      window.BusinessSavedPage.postMessage(location.href);
      observer.disconnect();
    };
    const observer = new MutationObserver(recover);
    observer.observe(document, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', recover);
    window.addEventListener('business-network-changed', recover);
    recover();
  }
  let applying = false;
  // Android passes a deployment identifier only after saving the complete
  // document and its assets. This function never accepts a destination URL.
  window.__businessRelease = (url, next) => {
    const current = document.documentElement?.getAttribute('data-dpl-id');
    if (!current || !/^[a-zA-Z0-9_-]{1,160}$/.test(next) || next === current)
      return;
    if (
      ![
        '/dashboard',
        '/dashboard/quotations',
        '/dashboard/crm/leads',
        '/dashboard/projects',
        '/dashboard/notifications',
        '/dashboard/execution/boq',
        '/dashboard/execution/cutlist',
      ].includes(location.pathname) ||
      location.search ||
      location.hash ||
      document.querySelector(
        'form:focus-within, [aria-modal="true"], audio:not([paused]), video',
      )
    )
      return;
    window.__businessRefresh(url, true);
  };
  window.__businessRefresh = (url, deployment = false) => {
    if (applying) return;
    if (
      !online() ||
      dirty ||
      window.businessEditorBusy ||
      location.href !== url ||
      document.visibilityState !== 'visible' ||
      !/^\/dashboard(?:\/|$)/.test(location.pathname) ||
      location.pathname.startsWith('/dashboard/whatsapp') ||
      document.querySelector(
        'input:focus, textarea:focus, select:focus, [contenteditable]:focus, dialog[open], [role="dialog"], details[open], [aria-busy="true"]',
      )
    )
      return;
    // Ordinary synced data should not reload the document.
    if (!deployment && typeof window.__businessRefreshRoute === 'function') {
      window.__businessRefreshRoute();
      return;
    }
    applying = true;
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
    window.businessPendingLeads = (owner) =>
      window.businessPhoneEdit({ kind: 'phone_leads', owner });
    window.businessPhoneEdit = (change) => {
      if (!window.businessPhoneOffline() && change.kind !== 'phone_leads')
        return null;
      const atSave = generation;
      const id = page + '-' + ++sequence;
      return new Promise((resolve) => {
        const finish = (result) => {
          if (result.queued && generation === atSave) dirty = false;
          if (result.queued && change.kind === 'cmd_create_lead')
            window.dispatchEvent(new Event('business-lead-saved'));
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
  const bridge = window.BusinessPhoneQueue;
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
        anchor.closest?.('[data-save-cutlist]') ||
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
  let serial = 0;
  const waiting = new Map();
  if (bridge)
    bridge.onmessage = (e) => {
      let result;
      try {
        result = JSON.parse(e.data);
      } catch {
        return;
      }
      waiting.get(result.id)?.(result);
      waiting.delete(result.id);
    };
  if (bridge)
    window.businessPhoneOutbox = (connectionId, waId) => {
      const id = String(++serial);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error('Saved messages are taking longer to load.'));
        }, 15000);
        waiting.set(id, (result) => {
          clearTimeout(timer);
          if (Array.isArray(result.rows)) resolve({ rows: result.rows });
          else reject(new Error('Could not read saved messages.'));
        });
        try {
          bridge.postMessage(
            JSON.stringify({ id, action: 'outbox', connectionId, waId }),
          );
        } catch {
          clearTimeout(timer);
          waiting.delete(id);
          reject(new Error('Could not read saved messages.'));
        }
      });
    };
  const savedInbox = (url) => {
    const id = String(++serial);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('Saved conversation is taking longer to load.'));
      }, 15000);
      waiting.set(id, (result) => {
        clearTimeout(timer);
        if (!result.data || !Number.isInteger(result.status)) {
          reject(new Error('Could not read the saved conversation.'));
          return;
        }
        resolve(
          new Response(JSON.stringify(result.data), {
            status: result.status,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      });
      try {
        bridge.postMessage(
          JSON.stringify({ id, action: 'inbox', url: url.href }),
        );
      } catch {
        clearTimeout(timer);
        waiting.delete(id);
        reject(new Error('Could not read the saved conversation.'));
      }
    });
  };
  const network = window.fetch.bind(window);
  const header = (headers, name) => {
    if (!headers) return '';
    if (typeof headers.get === 'function') return headers.get(name) || '';
    const entries = Array.isArray(headers) ? headers : Object.entries(headers);
    return (
      entries.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1] ||
      ''
    );
  };
  window.fetch = (input, options) => {
    let url;
    try {
      url = new URL(
        typeof input === 'string' ? input : input.href || input.url,
        location.href,
      );
    } catch {
      return network(input, options);
    }
    const method = (options?.method || input?.method || 'GET').toUpperCase();
    const headers = options?.headers || input?.headers;
    const sameOrigin = url.origin === location.origin;
    const flight =
      method === 'GET' &&
      sameOrigin &&
      /^\/dashboard(?:\/|$)/.test(url.pathname) &&
      (header(headers, 'RSC') === '1' || url.searchParams.has('_rsc'));
    const prefetch =
      header(headers, 'Next-Router-Prefetch') === '1' ||
      header(headers, 'Purpose') === 'prefetch' ||
      header(headers, 'Sec-Purpose').includes('prefetch');
    const savedDocument = () => {
      url.searchParams.delete('_rsc');
      // A full navigation preserves the URL and UI while Android serves the
      // authenticated saved HTML. Never feed HTML to Next's Flight parser.
      location.assign(url.href);
      return new Promise(() => {});
    };
    if (flight && !online()) {
      if (prefetch)
        return Promise.reject(
          new TypeError('Page prefetch waits for connection.'),
        );
      return savedDocument();
    }
    const fallback = () => {
      if (
        bridge &&
        method === 'GET' &&
        sameOrigin &&
        url.pathname === '/api/whatsapp/inbox' &&
        location.pathname.replace(/\/$/, '') === '/dashboard/whatsapp'
      ) {
        if (!online()) return savedInbox(url);
        return network(input, options).catch((error) => {
          if (error?.name === 'TypeError') return savedInbox(url);
          throw error;
        });
      }
      if (
        settings &&
        sameOrigin &&
        url.pathname !== '/api/mobile/logout' &&
        !online() &&
        (method !== 'GET' ||
          /^\/api\/(whatsapp|mobile)(?:\/|$)/.test(url.pathname)) &&
        /^\/dashboard(?:\/|$)/.test(location.pathname)
      )
        return Promise.reject(
          new TypeError(
            'This operation requires Sync. Check your phone drafts before retrying.',
          ),
        );
      const request = network(input, options);
      if (!flight || prefetch) return request;
      // Some proxies return a 503/504 (or an HTML error document) rather than
      // rejecting fetch when connectivity fails. Next cannot parse that as
      // Flight data. Navigate to a saved document instead of rendering its
      // generic error boundary. Never hide an authentication response.
      return request.then(
        (response) => {
          const type = response.headers?.get?.('content-type') || '';
          // Never substitute an offline page for an authentication redirect.
          // A fetch to a protected route can follow a 302 to the login HTML.
          const redirectedToLogin =
            response.redirected &&
            typeof response.url === 'string' &&
            /^\/(?:login|client\/login|auth\/)/.test(
              new URL(response.url, location.href).pathname,
            );
          if (
            !redirectedToLogin &&
            ([502, 503, 504].includes(response.status) ||
              (response.ok && type.includes('text/html')))
          )
            return savedDocument();
          return response;
        },
        (error) => {
          if (error?.name === 'TypeError') return savedDocument();
          throw error;
        },
      );
    };
    if (
      !bridge ||
      online() ||
      location.pathname.replace(/\/$/, '') !== '/dashboard/whatsapp' ||
      method !== 'POST' ||
      typeof options?.body !== 'string' ||
      !sameOrigin ||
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
    const requestedId = header(headers, 'X-Business-OS-Local-Id');
    const localId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(
      requestedId,
    )
      ? requestedId
      : crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        const error = new Error(
          'The phone has not confirmed this message yet. Check the chat before retrying.',
        );
        error.deliveryUnknown = true;
        error.localId = localId;
        reject(error);
      }, 15000);
      waiting.set(id, (result) => {
        clearTimeout(timer);
        if (!result.queued)
          reject(new Error('Could not save this message on the phone.'));
        else
          resolve(
            new Response(
              JSON.stringify({ queued: true, localId: result.localId }),
              {
                status: 202,
                headers: { 'Content-Type': 'application/json' },
              },
            ),
          );
      });
      try {
        bridge.postMessage(JSON.stringify({ id, payload, localId }));
      } catch {
        clearTimeout(timer);
        waiting.delete(id);
        reject(new Error('Could not save this message on the phone.'));
      }
    });
  };
})();
