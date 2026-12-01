import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import worker, { cacheKind, canStore } from './worker.mjs';

const secret = 'test-only-edge-secret-not-a-deployment-credential'.repeat(2);
const ver1 = 'release-one:11111111-1111-4111-8111-111111111111:true';
const ver2 = 'release-two:22222222-2222-4222-8222-222222222222:false';
const host = 'company.sghomesinterior.in';
let entries, versions, fetches, tasks, savedFetch, savedCaches;
const nav = (hostname = host, path = '/', headers = {}) =>
  new Request('https://' + hostname + path, {
    headers: { accept: 'text/html', ...headers },
  });

beforeEach(() => {
  entries = new Map();
  versions = new Map([
    [host, ver1],
    ['other.sghomesinterior.in', ver1],
  ]);
  fetches = [];
  tasks = [];
  savedFetch = globalThis.fetch;
  savedCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(request) {
        return entries.get(request.url)?.clone();
      },
      async put(request, response) {
        entries.set(request.url, response.clone());
      },
    },
  };
  globalThis.fetch = async (request, options) => {
    const originalHost = request.headers.get('x-business-os-edge-host');
    const path = new URL(request.url).pathname;
    fetches.push({ path, originalHost, method: request.method });
    assert.equal(new URL(request.url).hostname, 'sghomesinterior.in');
    assert.match(
      request.headers.get('x-business-os-edge-signature'),
      /^[a-f0-9]{64}$/,
    );
    assert.equal(request.headers.get('authorization'), null);
    assert.equal(request.headers.get('cookie'), null);
    assert.equal(options.cache, 'no-store');
    if (path === '/api/edge-cache-key') {
      if (request.method === 'POST') return new Response(null, { status: 204 });
      const key = versions.get(originalHost);
      return key
        ? Response.json({ key })
        : new Response('Not found', { status: 404 });
    }
    if (!versions.has(originalHost))
      return new Response('Not found', { status: 404 });
    if (path.startsWith('/_next/static/'))
      return new Response('asset', {
        headers: {
          'content-type': 'text/css',
          'cache-control': 'public, max-age=31536000, immutable',
        },
      });
    if (path.startsWith('/assets/'))
      return new Response('public bitmap', {
        headers: { 'content-type': 'image/webp', 'cache-control': 'no-store' },
      });
    return new Response(originalHost + ':' + versions.get(originalHost), {
      headers: {
        'content-type': 'text/html',
        'cache-control': 'private, no-store',
      },
    });
  };
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  globalThis.caches = savedCaches;
});
async function run(request) {
  const response = await worker.fetch(
    request,
    { BUSINESS_OS_PUBLIC_EDGE_SECRET: secret },
    {
      waitUntil(promise) {
        tasks.push(promise);
      },
    },
  );
  await Promise.all(tasks.splice(0));
  return response;
}

test('first load misses, subsequent load hits; live authorization and view counting remain', async () => {
  const first = await run(nav());
  assert.equal(first.headers.get('x-business-os-edge-cache'), 'MISS');
  const second = await run(nav());
  assert.equal(second.headers.get('x-business-os-edge-cache'), 'HIT');
  assert.equal(await first.text(), await second.text());
  assert.equal(
    second.headers.get('cache-control'),
    'private, no-store, no-transform',
  );
  assert.equal(fetches.filter((x) => x.path === '/').length, 1);
  assert.equal(
    fetches.filter(
      (x) => x.path === '/api/edge-cache-key' && x.method === 'GET',
    ).length,
    2,
  );
  assert.equal(
    fetches.filter(
      (x) => x.path === '/api/edge-cache-key' && x.method === 'POST',
    ).length,
    1,
  );
});

test('new publication and different hostname cannot reuse old cached content', async () => {
  await run(nav());
  const other = await run(nav('other.sghomesinterior.in'));
  assert.equal(other.headers.get('x-business-os-edge-cache'), 'MISS');
  assert.match(await other.text(), /^other.sghomesinterior.in:/);
  versions.set(host, ver2);
  const newer = await run(nav());
  assert.equal(newer.headers.get('x-business-os-edge-cache'), 'MISS');
  assert.match(await newer.text(), /release-two/);
});

test('unpublish or revoked domain never serves the previous cache', async () => {
  await run(nav());
  versions.delete(host);
  const revoked = await run(nav());
  assert.equal(revoked.status, 404);
  assert.equal(revoked.headers.get('x-business-os-edge-cache'), 'BYPASS');
});

test('private or noncanonical requests bypass cache and internal endpoints are hidden', async () => {
  for (const request of [
    nav(host, '/?tracking=1'),
    nav(host, '/', { cookie: 'session=private' }),
    nav(host, '/', { authorization: 'Bearer test' }),
    nav(host, '/', { rsc: '1' }),
    nav(host, '/dashboard'),
    nav(host, '/api/enquiry'),
    nav(host, '/', { range: 'bytes=0-10' }),
    new Request('https://' + host, { method: 'POST' }),
  ])
    assert.equal(cacheKind(request), null);
  assert.equal((await run(nav(host, '/api/edge-cache-key'))).status, 404);
  assert.equal((await run(nav(host, '/dashboard'))).status, 404);
  assert.equal((await run(nav(host, '/api/enquiry'))).status, 404);
  assert.equal((await run(nav('www.sghomesinterior.in'))).status, 404);
  assert.equal(
    (await run(nav(host, '/?tracking=1'))).headers.get(
      'x-business-os-edge-cache',
    ),
    'BYPASS',
  );
  assert.equal(entries.size, 0);
});

test('public media cache is version scoped, immutable framework assets use browser cache', async () => {
  const path = '/assets/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  assert.equal(
    (await run(nav(host, path))).headers.get('x-business-os-edge-cache'),
    'MISS',
  );
  assert.equal(
    (await run(nav(host, path))).headers.get('x-business-os-edge-cache'),
    'HIT',
  );
  versions.set(host, ver2);
  assert.equal(
    (await run(nav(host, path))).headers.get('x-business-os-edge-cache'),
    'MISS',
  );
  const css = await run(nav(host, '/_next/static/chunks/app-abc.css'));
  assert.equal(
    css.headers.get('cache-control'),
    'public, max-age=31536000, immutable',
  );
  assert.equal(
    (await run(nav(host, '/_next/static/chunks/app-abc.css'))).headers.get(
      'x-business-os-edge-cache',
    ),
    'HIT',
  );
});

test('redirects, errors, arbitrary media and set-cookie responses cannot be stored', () => {
  assert.equal(
    canStore(
      new Response('no', {
        status: 404,
        headers: { 'content-type': 'text/html' },
      }),
      'html',
    ),
    false,
  );
  assert.equal(
    canStore(
      new Response('no', {
        headers: { 'content-type': 'text/html', 'set-cookie': 'x=1' },
      }),
      'html',
    ),
    false,
  );
  assert.equal(
    canStore(
      new Response('no', { headers: { 'content-type': 'application/json' } }),
      'asset',
    ),
    false,
  );
  assert.equal(
    canStore(
      new Response('no', { headers: { 'content-type': 'text/css' } }),
      'static',
    ),
    false,
  );
});
