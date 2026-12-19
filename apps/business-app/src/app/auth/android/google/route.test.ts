import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const state = vi.hoisted(() => ({
  createServerDatabase: vi.fn(),
  isSupabaseConfigured: vi.fn(),
  signInWithIdToken: vi.fn(),
  resolveLoginDestination: vi.fn(),
}));

vi.mock('@business-os/database/server', () => ({
  createServerDatabase: state.createServerDatabase,
  isSupabaseConfigured: state.isSupabaseConfigured,
}));
vi.mock('@business-os/auth/login-destination', () => ({
  resolveLoginDestination: state.resolveLoginDestination,
}));

const clientId = '1234567890-native-test.apps.googleusercontent.com';
const origin = 'https://business.example';
const nonce = 'n'.repeat(43);
const client = { auth: { signInWithIdToken: state.signInWithIdToken } };

// Deliberately unsigned fixtures: only the mocked Supabase result may establish
// a session, never the decoded sub or another client-supplied identity field.
function idToken(overrides: Record<string, unknown> = {}) {
  const payload = {
    aud: clientId,
    nonce: createHash('sha256').update(nonce).digest('hex'),
    sub: 'untrusted-decoded-user',
    ...overrides,
  };
  return `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(
    JSON.stringify(payload),
  ).toString('base64url')}.dGVzdC1zaWduYXR1cmU`;
}

function body(overrides: Record<string, unknown> = {}) {
  return { idToken: idToken(), nonce, audience: 'business', ...overrides };
}

function rawRequest(value: string, extraHeaders: Record<string, string> = {}) {
  return new Request('http://127.0.0.1:3000/auth/android/google', {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
    body: value,
  });
}

function request(
  value: unknown = body(),
  extraHeaders: Record<string, string> = {},
) {
  return rawRequest(JSON.stringify(value), extraHeaders);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('APP_ENV', 'production');
  vi.stubEnv('ANDROID_GOOGLE_WEB_CLIENT_ID', clientId);
  state.isSupabaseConfigured.mockReturnValue(true);
  state.createServerDatabase.mockResolvedValue(client);
  state.signInWithIdToken.mockResolvedValue({
    error: null,
    data: {
      session: {
        user: { id: 'supabase-verified-user' },
        access_token: 'private-session-access',
        refresh_token: 'private-session-refresh',
      },
    },
  });
  state.resolveLoginDestination.mockResolvedValue('/dashboard');
});

afterEach(() => vi.unstubAllEnvs());

describe('native Google configuration gate', () => {
  it.each([
    undefined,
    '',
    'not-a-client',
    `${clientId},another.apps.googleusercontent.com`,
    `https://${clientId}`,
  ])('stays disabled for unconfigured or invalid client %s', async (value) => {
    vi.stubEnv('ANDROID_GOOGLE_WEB_CLIENT_ID', value);
    const response = GET();
    expect(await response.json()).toEqual({ enabled: false });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect((await POST(request())).status).toBe(503);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it('returns only the configured public client ID without caching it', async () => {
    vi.stubEnv('ANDROID_GOOGLE_WEB_CLIENT_ID', ` ${clientId} `);
    const response = GET();
    expect(await response.json()).toEqual({ enabled: true, clientId });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('requires Supabase configuration on both methods', async () => {
    state.isSupabaseConfigured.mockReturnValue(false);
    expect(await GET().json()).toEqual({ enabled: false });
    expect((await POST(request())).status).toBe(503);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });
});

describe('native Google request protections', () => {
  it.each(['', 'null', 'not-an-origin', 'https://attacker.example'])(
    'rejects missing or foreign Origin %s before authenticating',
    async (value) => {
      expect((await POST(request(body(), { origin: value }))).status).toBe(403);
      expect(state.createServerDatabase).not.toHaveBeenCalled();
    },
  );

  it('rejects cross-site browser metadata even with a matching Origin', async () => {
    expect(
      (await POST(request(body(), { 'sec-fetch-site': 'cross-site' }))).status,
    ).toBe(403);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it('cannot authorize an attacker using forwarded host headers', async () => {
    vi.stubEnv('APP_ORIGIN', undefined);
    const response = await POST(
      request(body(), {
        origin: 'https://attacker.example',
        'x-forwarded-host': 'attacker.example',
        'x-forwarded-proto': 'https',
      }),
    );
    expect(response.status).toBe(403);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded', ''])(
    'rejects non-JSON content type %s',
    async (contentType) => {
      expect(
        (await POST(request(body(), { 'content-type': contentType }))).status,
      ).toBe(415);
      expect(state.createServerDatabase).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    [],
    body({ idToken: 'not-a-jwt' }),
    body({ idToken: `${'a'.repeat(8192)}.b.c` }),
    body({ nonce: undefined }),
    body({ nonce: 'short' }),
    body({ nonce: ' '.repeat(43) }),
    body({ audience: 'https://attacker.example' }),
  ])('rejects malformed or unsupported input %#', async (value) => {
    expect((await POST(request(value))).status).toBe(400);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it('does not expose a JSON parser error', async () => {
    const response = await POST(rawRequest('{invalid'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'Google sign-in unavailable.',
    });
  });

  it('caps declared request size before reading or authenticating', async () => {
    expect(
      (await POST(request(body(), { 'content-length': '16385' }))).status,
    ).toBe(413);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it('caps actual UTF-8 bytes despite a smaller declared length', async () => {
    const response = await POST(
      request(body({ padding: '€'.repeat(6000) }), { 'content-length': '1' }),
    );
    expect(response.status).toBe(413);
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it('cancels a chunked body as soon as it exceeds the byte bound', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8192));
        controller.enqueue(new Uint8Array(8193));
      },
      cancel,
    });
    const response = await POST(
      new Request('http://127.0.0.1:3000/auth/android/google', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: stream,
        duplex: 'half',
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(state.createServerDatabase).not.toHaveBeenCalled();
  });

  it('accepts the exact size bound and rejects the next byte', async () => {
    const encoded = JSON.stringify(body()).padEnd(16384, ' ');
    expect((await POST(rawRequest(encoded))).status).toBe(200);
    expect((await POST(rawRequest(`${encoded} `))).status).toBe(413);
    expect(state.signInWithIdToken).toHaveBeenCalledOnce();
  });

  it.each([
    { aud: 'another-web-client.apps.googleusercontent.com' },
    { aud: [clientId] },
    { aud: undefined },
    { nonce: undefined },
    { nonce: 'wrong-nonce' },
    { nonce },
  ])('rejects wrong audience or nonce before exchange %#', async (claims) => {
    const response = await POST(request(body({ idToken: idToken(claims) })));
    expect(response.status).toBe(401);
    expect(state.signInWithIdToken).not.toHaveBeenCalled();
  });
});

describe('native Google verified session', () => {
  it.each([
    ['business', '/client'],
    ['client', '/dashboard'],
  ])(
    'routes %s sign-in by trusted grants to %s',
    async (audience, destination) => {
      state.resolveLoginDestination.mockResolvedValue(destination);
      const input = body({ audience, next: 'https://attacker.example' });
      const response = await POST(request(input));
      expect(response.status).toBe(200);
      expect(state.signInWithIdToken).toHaveBeenCalledWith({
        provider: 'google',
        token: input.idToken,
        nonce,
      });
      expect(state.resolveLoginDestination).toHaveBeenCalledWith(
        client,
        'supabase-verified-user',
        { preferClient: audience === 'client' },
      );
      expect(await response.json()).toEqual({ destination });
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    },
  );

  it('does not trust decoded claims when Supabase rejects the signature', async () => {
    state.signInWithIdToken.mockResolvedValue({
      error: { message: 'invalid signature: private-token-detail' },
      data: { session: null },
    });
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: 'Google sign-in unavailable.',
    });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(state.resolveLoginDestination).not.toHaveBeenCalled();
  });

  it('requires a verified session, not just a returned user', async () => {
    state.signInWithIdToken.mockResolvedValue({
      error: null,
      data: { session: null, user: { id: 'user-without-session' } },
    });
    expect((await POST(request())).status).toBe(401);
    expect(state.resolveLoginDestination).not.toHaveBeenCalled();
  });

  it('does not expose backend exceptions', async () => {
    state.createServerDatabase.mockRejectedValue(
      new Error('private-configuration-detail'),
    );
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: 'Google sign-in unavailable.',
    });
  });

  it('never returns a destination outside the two existing landing areas', async () => {
    state.resolveLoginDestination.mockResolvedValue('https://attacker.example');
    expect((await POST(request())).status).toBe(502);
  });
});
