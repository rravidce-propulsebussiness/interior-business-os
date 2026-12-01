// Signed gateway for managed company and custom hostnames. Every cache lookup
// revalidates the exact hostname, publication and entitlement at the origin.
// The edge stores only public representations, never workspace data.
const BASE = 'sghomesinterior.in';
const RESERVED = new Set([
  'www',
  'sites',
  'admin',
  'api',
  'auth',
  'dashboard',
  'login',
  'register',
  'mail',
  'webmail',
  'ftp',
  'autodiscover',
  'autoconfig',
  'customers',
  'proxy-fallback',
]);
const KEY_PATH = '/api/edge-cache-key';
const encoder = new TextEncoder();
const PRIVATE = 'private, no-store, no-transform';
const KEY_PATTERN = /^[a-zA-Z0-9._-]{1,80}:[0-9a-f-]{36}:(true|false)$/;
const PLATFORM_PATH = /^\/(?:api|dashboard|auth|admin|login|register)(?:\/|$)/;

function validDnsHostname(hostname) {
  if (!hostname || hostname.length > 253 || hostname.includes('..'))
    return false;
  const labels = hostname.split('.');
  if (labels.length < 2) return false;
  if (
    !labels.every(
      (label) =>
        label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
    )
  )
    return false;
  const tld = labels[labels.length - 1];
  return /^[a-z]{2,63}$/.test(tld) || /^xn--[a-z0-9-]{2,59}$/.test(tld);
}
function routableHostname(hostname) {
  if (!validDnsHostname(hostname) || hostname === BASE) return false;
  if (hostname.endsWith('.' + BASE)) {
    const label = hostname.slice(0, -(BASE.length + 1));
    return (
      !label.includes('.') &&
      !RESERVED.has(label) &&
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(label)
    );
  }
  return true;
}

export function cacheKind(request) {
  const input = new URL(request.url);
  if (request.method !== 'GET' || input.search) return null;
  for (const name of [
    'authorization',
    'cookie',
    'range',
    'if-match',
    'if-none-match',
    'if-modified-since',
    'if-unmodified-since',
    'if-range',
    'rsc',
    'next-router-state-tree',
    'next-router-prefetch',
    'next-router-segment-prefetch',
    'next-url',
    'purpose',
    'sec-purpose',
  ]) {
    if (request.headers.has(name)) return null;
  }
  if (
    /\b(?:no-cache|no-store)\b/i.test(
      request.headers.get('cache-control') ?? '',
    )
  )
    return null;
  if (/^\/assets\/[0-9a-f-]{36}$/.test(input.pathname)) return 'asset';
  if (
    /^\/_next\/static\/[a-zA-Z0-9_./-]+$/.test(input.pathname) &&
    !input.pathname.includes('..')
  )
    return 'static';
  if (
    !/^\/[a-z0-9/-]{0,500}$/.test(input.pathname) ||
    input.pathname.includes('//')
  )
    return null;
  if (
    /^\/(?:api|dashboard|auth|admin|login|register|public-site|q|brochure|assets|_next)(?:\/|$)/.test(
      input.pathname,
    )
  )
    return null;
  return (request.headers.get('accept') ?? '').includes('text/html')
    ? 'html'
    : null;
}

export function canStore(response, kind) {
  if (response.status !== 200 || response.headers.has('set-cookie'))
    return false;
  const type = (response.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (kind === 'html') return type === 'text/html';
  if (kind === 'asset')
    return /^(image\/(?:jpeg|png|webp|avif|gif)|video\/(?:mp4|webm)|application\/pdf)$/.test(
      type,
    );
  return (
    kind === 'static' &&
    /(?:^text\/(?:css|javascript)$|^application\/(?:javascript|x-javascript)$|^font\/)/.test(
      type,
    ) &&
    /\bimmutable\b/.test(response.headers.get('cache-control') ?? '')
  );
}

function cacheRequest(input, version, kind) {
  const url = new URL(input);
  url.pathname =
    '/__business-os-cache/v1/' +
    kind +
    '/' +
    encodeURIComponent(version) +
    input.pathname;
  url.search = '';
  return new Request(url, { method: 'GET' });
}

async function signedRequest(request, secret, originalHost, path) {
  const input = new URL(request.url);
  const source = path ? new URL(path, input) : input;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const payload = [
    timestamp,
    originalHost,
    request.method.toUpperCase(),
    source.pathname + source.search,
  ].join('\n');
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  const signature = [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const upstream = new URL(source);
  upstream.hostname = BASE;
  const forwarded = new Request(upstream, request);
  for (const header of [
    'cookie',
    'authorization',
    'x-forwarded-host',
    'x-business-os-public-host',
    'x-business-os-edge-host',
    'x-business-os-edge-time',
    'x-business-os-edge-signature',
    'x-business-os-edge-cache',
  ])
    forwarded.headers.delete(header);
  forwarded.headers.set('x-business-os-edge-host', originalHost);
  forwarded.headers.set('x-business-os-edge-time', timestamp);
  forwarded.headers.set('x-business-os-edge-signature', signature);
  return forwarded;
}

async function origin(request, secret, host, path) {
  return fetch(await signedRequest(request, secret, host, path), {
    redirect: 'manual',
    cache: 'no-store',
  });
}

function clientResponse(response, originalHost, status, kind) {
  const headers = new Headers(response.headers);
  headers.delete('set-cookie');
  // Only immutable framework assets may be cached by the browser. A public
  // website and its media must revalidate access on every visitor request.
  headers.set(
    'cache-control',
    kind === 'static' && canStore(response, 'static')
      ? 'public, max-age=31536000, immutable'
      : PRIVATE,
  );
  headers.set('x-business-os-edge-cache', status);
  const location = headers.get('location');
  if (location) {
    const target = new URL(location, 'https://' + BASE);
    if (target.hostname === BASE) {
      target.hostname = originalHost;
      headers.set('location', target.toString());
    }
  }
  return new Response(response.body, { status: response.status, headers });
}

const worker = {
  async fetch(request, env, ctx) {
    const input = new URL(request.url);
    const host = input.hostname.toLowerCase();
    if (!routableHostname(host))
      return new Response('Not found', { status: 404 });
    // This worker is only a public-website gateway. Never forward platform
    // routes through signedRequest(), which intentionally removes cookies and
    // Authorization headers. This protects dashboard sessions if a broad
    // Cloudflare route is accidentally applied to a customer hostname.
    if (PLATFORM_PATH.test(input.pathname))
      return new Response('Not found', {
        status: 404,
        headers: { 'cache-control': PRIVATE },
      });
    const secret = env.BUSINESS_OS_PUBLIC_EDGE_SECRET;
    if (!secret || secret.length < 40)
      return new Response('Public website gateway not configured', {
        status: 503,
      });
    // The cache key and view metric are internal gateway operations.
    if (input.pathname === KEY_PATH)
      return new Response('Not found', { status: 404 });
    const kind = cacheKind(request);
    if (!kind)
      return clientResponse(
        await origin(request, secret, host),
        host,
        'BYPASS',
        kind,
      );

    let version = 'immutable';
    if (kind !== 'static') {
      // Critical: never use an old cache entry if current authorization cannot
      // be verified. Missing migrations / old origin safely bypass the cache.
      try {
        const check = await origin(
          new Request(input, { method: 'GET' }),
          secret,
          host,
          KEY_PATH,
        );
        if (!check.ok)
          return clientResponse(
            await origin(request, secret, host),
            host,
            'BYPASS',
            kind,
          );
        const body = await check.json();
        if (typeof body.key !== 'string' || !KEY_PATTERN.test(body.key))
          return clientResponse(
            await origin(request, secret, host),
            host,
            'BYPASS',
            kind,
          );
        version = body.key;
      } catch {
        return clientResponse(
          await origin(request, secret, host),
          host,
          'BYPASS',
          kind,
        );
      }
    }
    const key = cacheRequest(input, version, kind);
    const cache = caches.default;
    let hit;
    try {
      hit = await cache.match(key);
    } catch {
      /* cache unavailable; origin remains authoritative */
    }
    if (hit) {
      if (kind === 'html') {
        const metricUrl =
          KEY_PATH + '?page=' + encodeURIComponent(input.pathname);
        ctx.waitUntil(
          origin(
            new Request(input, { method: 'POST' }),
            secret,
            host,
            metricUrl,
          )
            .then(() => undefined)
            .catch(() => undefined),
        );
      }
      return clientResponse(hit, host, 'HIT', kind);
    }
    // Use the same complete HTML representation for browsers and crawlers;
    // stripping router headers alone is insufficient for RSC requests.
    const forward = new Request(request);
    if (kind === 'html')
      forward.headers.set('user-agent', 'BusinessOS-Public-Website');
    const response = await origin(forward, secret, host);
    if (canStore(response, kind)) {
      const copy = response.clone();
      const headers = new Headers(copy.headers);
      headers.set(
        'cache-control',
        kind === 'static'
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600, no-transform',
      );
      headers.delete('set-cookie');
      const stored = new Response(copy.body, { status: copy.status, headers });
      ctx.waitUntil(cache.put(key, stored).catch(() => undefined));
    }
    return clientResponse(response, host, 'MISS', kind);
  },
};
export default worker;
