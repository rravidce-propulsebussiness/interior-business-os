import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const script = readFileSync(
  new URL('../hybrid/src/main/assets/offline.js', import.meta.url),
  'utf8',
);
function phone(online, ok = true, options = {}) {
  const requests = [],
    queued = [],
    destinations = [],
    events = [],
    timers = [],
    bridgeRequests = [];
  const location = new URL('https://sghomesinterior.in/dashboard/whatsapp');
  location.assign = (url) => destinations.push(url);
  const bridge = {
    postMessage(data) {
      const request = JSON.parse(data);
      const { id, payload, action } = request;
      queued.push(payload ?? action);
      bridgeRequests.push(request);
      if (options.noAck) return;
      bridge.onmessage({
        data: JSON.stringify(
          action === 'outbox'
            ? { id, rows: [{ id: 'local-message', status: 'queued' }] }
            : action === 'inbox'
              ? {
                  id,
                  status: 200,
                  data: { rows: [{ id: 'saved-thread-row' }] },
                }
              : { id, queued: ok, localId: request.localId },
        ),
      });
    },
  };
  const window = {
    BusinessPhoneQueue: bridge,
    BusinessSavedPage: options.savedPage,
    addEventListener() {},
    dispatchEvent: (event) => events.push(event),
    fetch: async (url) => {
      requests.push(url);
      return options.network ? options.network(url) : 'network';
    },
  };
  window.top = window;
  if (options.path) location.pathname = options.path;
  let handler;
  const document = {
    visibilityState: 'visible',
    querySelector: () => ({ textContent: options.title }),
    addEventListener(_, cb) {
      handler = cb;
    },
  };
  runInNewContext(script, {
    window,
    location,
    navigator: { onLine: online },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
      }
      observe() {
        options.check = this.callback;
      }
      disconnect() {}
    },
    document,
    URL,
    Response,
    setTimeout: options.noAck
      ? (callback) => {
          timers.push(callback);
          return timers.length;
        }
      : setTimeout,
    clearTimeout: options.noAck ? () => {} : clearTimeout,
    crypto: globalThis.crypto,
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options?.detail;
      }
    },
  });
  const click = (href) =>
    handler({
      button: 0,
      target: { closest: () => ({ href, hasAttribute: () => false }) },
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  const post = (messageType = 'text', url = '/api/whatsapp/messages') =>
    window.fetch(url, {
      method: 'POST',
      body: JSON.stringify({ messageType, body: 'Offline test' }),
    });
  return {
    requests,
    queued,
    post,
    click,
    destinations,
    window,
    events,
    bridgeRequests,
    timers,
  };
}
test('online navigation and sends are untouched', async () => {
  const p = phone(true);
  p.click('/dashboard/projects');
  assert.deepEqual(p.destinations, []);
  assert.equal(await p.post(), 'network');
  assert.deepEqual(p.queued, []);
});
test('offline links keep the website route and query', () => {
  const p = phone(false);
  p.click('/dashboard/finance?tab=invoices');
  p.click('https://other.invalid/dashboard');
  p.click('/auth/signout');
  assert.deepEqual(p.destinations, [
    'https://sghomesinterior.in/dashboard/finance?tab=invoices',
  ]);
});
test('a text reply waits for phone acknowledgement and never sends twice', async () => {
  const p = phone(false);
  const response = await p.post();
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), {
    queued: true,
    localId: p.bridgeRequests[0].localId,
  });
  assert.match(p.bridgeRequests[0].localId, /^[0-9a-f-]{36}$/i);
  assert.equal(p.queued.length, 1);
  assert.deepEqual(p.requests, []);
});
test('queue storage errors remain visible', async () => {
  await assert.rejects(phone(false, false).post(), /Could not save/);
});
test('no payment, media, or cross-origin request is replayed', async () => {
  const p = phone(false);
  await p.post('media');
  await p.post('text', '/api/payments');
  await p.post('text', 'https://other.invalid/api/whatsapp/messages');
  assert.equal(p.requests.length, 3);
  assert.deepEqual(p.queued, []);
});
test('saved document cards open the phone copy without a network request', () => {
  const p = phone(false);
  p.click(
    '/api/whatsapp/media?connectionId=214dda3f-28d3-4330-beb8-286276012067&mediaId=phone-214dda3f-28d3-4330-beb8-286276012068',
  );
  assert.deepEqual(p.queued, ['document']);
  assert.deepEqual(p.requests, []);
});

test('Next router navigation uses the saved document before a Flight error can render', () => {
  const p = phone(false);
  p.window.fetch('/dashboard/projects?tab=overview&_rsc=abc', {
    headers: { RSC: '1' },
  });
  assert.deepEqual(p.destinations, [
    'https://sghomesinterior.in/dashboard/projects?tab=overview',
  ]);
  assert.deepEqual(p.requests, []);
});
test('Next Flight 503 recovers through saved HTML instead of the React error page', async () => {
  const p = phone(true, true, {
    network: () => new Response('Service unavailable', { status: 503 }),
  });
  // The phone can appear connected when the reverse proxy is unavailable.
  const pending = p.window.fetch('/dashboard/projects?tab=overview&_rsc=abc', {
    headers: { RSC: '1' },
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(p.destinations, [
    'https://sghomesinterior.in/dashboard/projects?tab=overview',
  ]);
  // The pending client transition must not feed an HTML failure to Next.
  void pending;
});

test('Next Flight HTML error responses use the saved document', async () => {
  const p = phone(true, true, {
    network: () =>
      new Response('<html>maintenance</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
  });
  const pending = p.window.fetch('/dashboard/finance?_rsc=abc', {
    headers: { RSC: '1' },
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(p.destinations, [
    'https://sghomesinterior.in/dashboard/finance',
  ]);
  void pending;
});

test('authentication errors and non-Flight APIs are not hidden by offline recovery', async () => {
  const p = phone(true, true, {
    network: () => new Response('Unauthorized', { status: 401 }),
  });
  const response = await p.window.fetch('/dashboard/projects?_rsc=abc', {
    headers: { RSC: '1' },
  });
  assert.equal(response.status, 401);
  assert.deepEqual(p.destinations, []);
  const api = await p.window.fetch('/api/payment', { method: 'GET' });
  assert.equal(api.status, 401);
});

test('a redirected login response is never replaced by a cached dashboard', async () => {
  const p = phone(true, true, {
    network: () => ({
      ok: true,
      status: 200,
      redirected: true,
      url: 'https://sghomesinterior.in/login',
      headers: { get: () => 'text/html; charset=utf-8' },
    }),
  });
  const response = await p.window.fetch('/dashboard/projects?_rsc=abc', {
    headers: { RSC: '1' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(p.destinations, []);
});

test('background Next prefetch never navigates the visible page offline', async () => {
  const p = phone(false);
  await assert.rejects(
    p.window.fetch('/dashboard/projects?_rsc=abc', {
      headers: { RSC: '1', 'Next-Router-Prefetch': '1' },
    }),
    /prefetch waits/,
  );
  assert.deepEqual(p.destinations, []);
  assert.deepEqual(p.requests, []);
});
test('Android network validation is visible to React and offline links immediately', () => {
  const p = phone(true);
  p.window.__businessNetwork(false);
  assert.equal(p.window.businessPhoneOffline(), true);
  assert.equal(p.events[0].type, 'business-network-changed');
  assert.equal(p.events[0].detail.online, false);
  p.click('/dashboard/whatsapp?connectionId=test');
  assert.equal(p.destinations.length, 1);
  p.window.__businessNetwork(true);
  assert.equal(p.window.businessPhoneOffline(), false);
  assert.equal(p.events[1].detail.online, true);
  p.window.__businessNetwork(true);
  assert.equal(p.events.length, 2);
});
test('durable outbox can be read while online without sending messages', async () => {
  const p = phone(true);
  const result = await p.window.businessPhoneOutbox('connection', 'customer');
  assert.equal(result.rows[0].id, 'local-message');
  assert.equal(result.rows[0].status, 'queued');
  assert.deepEqual(p.requests, []);
  assert.deepEqual(p.queued, ['outbox']);
});

test('validated but unreachable Wi-Fi reads saved thread without replacing HTTP auth failures', async () => {
  const url =
    '/api/whatsapp/inbox?section=thread&connectionId=line&waId=customer';
  const dropped = phone(true, true, {
    network: () => {
      throw new TypeError('Failed to fetch');
    },
  });
  const saved = await dropped.window.fetch(url);
  assert.equal((await saved.json()).rows[0].id, 'saved-thread-row');
  assert.deepEqual(dropped.queued, ['inbox']);
  const signedOut = phone(true, true, {
    network: () => new Response('{}', { status: 401 }),
  });
  assert.equal((await signedOut.window.fetch(url)).status, 401);
  assert.deepEqual(signedOut.queued, []);
});
test('a missing queue acknowledgement retains its durable id and uncertain delivery', async () => {
  const p = phone(false, true, { noAck: true });
  const id = '214dda3f-28d3-4330-beb8-286276012067';
  const pending = p.window.fetch('/api/whatsapp/messages', {
    method: 'POST',
    headers: { 'X-Business-OS-Local-Id': id },
    body: JSON.stringify({ messageType: 'text', body: 'Saved reply' }),
  });
  const checked = assert.rejects(pending, (error) => {
    assert.equal(error.deliveryUnknown, true);
    assert.equal(error.localId, id);
    return true;
  });
  assert.equal(p.bridgeRequests[0].localId, id);
  p.timers[0]();
  await checked;
});

test('offline error boundary opens the matching saved module once', () => {
  for (const name of ['projects', 'quotations', 'crm/leads', 'whatsapp']) {
    const saved = [];
    const options = {
      path: '/dashboard/' + name,
      savedPage: { postMessage: (url) => saved.push(url) },
    };
    phone(false, true, options);
    assert.deepEqual(saved, []);
    options.title = 'Unable to load this page';
    options.check();
    options.check();
    assert.deepEqual(saved, ['https://sghomesinterior.in' + options.path]);
  }
});

test('saved recovery ignores online errors and authentication screens', () => {
  const saved = [];
  const options = {
    title: 'Connection interrupted',
    savedPage: { postMessage: (url) => saved.push(url) },
  };
  phone(true, true, options);
  phone(false, true, { ...options, path: '/login' });
  phone(false, true, { ...options, title: 'Sign in' });
  assert.deepEqual(saved, []);
});

test('disconnected WhatsApp reads phone storage without a network request', async () => {
  const p = phone(false);
  const response = await p.window.fetch(
    '/api/whatsapp/inbox?section=thread&connectionId=line&waId=customer',
  );
  assert.equal((await response.json()).rows[0].id, 'saved-thread-row');
  assert.deepEqual(p.requests, []);
  assert.deepEqual(p.queued, ['inbox']);
});
test('Sync is off on connected Wi-Fi until enabled and can be paused again', async () => {
  const messages = [],
    requests = [];
  let button;
  const buttons = new Map();
  const positions = new Map();
  function insert(el, position) {
    buttons.set(el.id, el);
    positions.set(el.id, position);
    if (el.id === 'business-phone-settings') button = el;
  }
  const document = {
    visibilityState: 'visible',
    querySelector: () => ({
      prepend: (el) => insert(el, 'top'),
      append: (el) => insert(el, 'bottom'),
    }),
    getElementById: (id) => buttons.get(id),
    createElement: () => {
      const el = {
        style: {},
        remove: () => {
          buttons.delete(el.id);
          positions.delete(el.id);
          if (button === el) button = null;
        },
      };
      return el;
    },
    addEventListener() {},
  };
  const window = {
    BusinessSyncSettings: { postMessage: (value) => messages.push(value) },
    addEventListener() {},
    dispatchEvent() {},
    fetch: async (url) => {
      requests.push(url);
      return 'ok';
    },
  };
  window.top = window;
  const location = new URL('https://sghomesinterior.in/dashboard/settings');
  runInNewContext(script, {
    window,
    document,
    location,
    navigator: { onLine: true },
    URL,
    MutationObserver: class {
      observe() {}
    },
    CustomEvent: class {},
  });
  assert.equal(window.businessPhoneOffline(), true);
  window.__businessSync(false, true);
  assert.equal(button.textContent, 'Sync · Off');
  assert.equal(positions.get('business-phone-settings'), 'bottom');
  window.__businessUpdate('1.0.36', '', false);
  assert.equal(buttons.has('business-app-updates'), false);
  window.__businessUpdate('1.0.36', '1.0.37', false);
  assert.equal(
    buttons.get('business-app-updates').textContent,
    'Update available · 1.0.37',
  );
  assert.equal(positions.get('business-app-updates'), 'bottom');
  window.__businessUpdate('1.0.37', '', false);
  assert.equal(buttons.has('business-app-updates'), false);
  button.onclick();
  assert.deepEqual(messages, ['status', 'open']);
  await assert.rejects(
    window.fetch('/api/mobile/editor', { method: 'POST' }),
    /requires Sync/,
  );
  window.__businessNetwork(true);
  await assert.rejects(window.fetch('/api/whatsapp/labels'), /requires Sync/);
  assert.equal(requests.length, 0);
  window.__businessSync(true, true);
  assert.equal(button.textContent, 'Sync · On');
  assert.equal(
    await window.fetch('/api/mobile/editor', { method: 'POST' }),
    'ok',
  );
  window.__businessSync(false, false);
  assert.equal(window.businessPhoneOffline(), true);
  location.pathname = '/dashboard/quotations/example/preview';
  window.__businessUpdate('1.0.36', '1.0.37', false);
  window.__businessSync(false, false);
  assert.equal(buttons.has('business-app-updates'), false);
  assert.equal(positions.get('business-phone-settings'), 'top');
  button.onclick();
  assert.equal(messages.at(-1), 'print');
});
