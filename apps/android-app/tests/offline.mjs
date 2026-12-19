import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const script = readFileSync(
  new URL('../hybrid/src/main/assets/offline.js', import.meta.url),
  'utf8',
);
function phone(online, ok = true) {
  const requests = [],
    queued = [],
    destinations = [];
  const location = new URL('https://sghomesinterior.in/dashboard/whatsapp');
  location.assign = (url) => destinations.push(url);
  const bridge = {
    postMessage(data) {
      const { id, payload, action } = JSON.parse(data);
      queued.push(payload ?? action);
      bridge.onmessage({ data: JSON.stringify({ id, queued: ok }) });
    },
  };
  const window = {
    BusinessPhoneQueue: bridge,
    fetch: async (url) => {
      requests.push(url);
      return 'network';
    },
  };
  window.top = window;
  let handler;
  const document = {
    addEventListener(_, cb) {
      handler = cb;
    },
  };
  runInNewContext(script, {
    window,
    location,
    navigator: { onLine: online },
    document,
    URL,
    Response,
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
  return { requests, queued, post, click, destinations };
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
  assert.deepEqual(await response.json(), { queued: true });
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
