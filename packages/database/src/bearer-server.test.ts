import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServerClient: vi.fn(),
  cookies: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: state.createClient }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: state.createServerClient,
}));
vi.mock('next/headers', () => ({ cookies: state.cookies }));

import { createVerifiedBearerDatabase } from './server';

const userId = '11111111-1111-4111-8111-111111111111';
const token = 'unsigned.fixture.signature';
const publicKey = 'sb_publishable_' + 'a'.repeat(48);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://database.example.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', publicKey);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'private-fixture-must-never-be-used');
  state.createClient.mockImplementation(() => ({
    auth: { getUser: state.getUser },
  }));
  state.getUser.mockResolvedValue({
    data: { user: { id: userId, email: 'staff@example.invalid' } },
    error: null,
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('caller-scoped universal database', () => {
  it('uses only the public key and explicitly verifies the supplied token', async () => {
    const result = await createVerifiedBearerDatabase(token);
    expect(state.getUser).toHaveBeenCalledExactlyOnceWith(token);
    expect(state.createClient).toHaveBeenCalledWith(
      'https://database.example.invalid',
      publicKey,
      expect.objectContaining({
        global: expect.objectContaining({
          headers: { Authorization: `Bearer ${token}` },
        }),
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      }),
    );
    expect(result.user).toEqual({ id: userId, email: 'staff@example.invalid' });
    expect(state.cookies).not.toHaveBeenCalled();
    expect(state.createServerClient).not.toHaveBeenCalled();
  });

  it('creates a fresh client for each caller and retains no session cache', async () => {
    const first = await createVerifiedBearerDatabase(token);
    const second = await createVerifiedBearerDatabase('second.fixture.token');
    expect(first.client).not.toBe(second.client);
    expect(state.createClient).toHaveBeenCalledTimes(2);
    expect(state.getUser).toHaveBeenNthCalledWith(2, 'second.fixture.token');
  });

  it.each(['', 'not-a-jwt', 'a.b.c,another', 'a'.repeat(8193) + '.b.c'])(
    'rejects malformed or oversized tokens before any provider call',
    async (value) => {
      await expect(createVerifiedBearerDatabase(value)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
      expect(state.createClient).not.toHaveBeenCalled();
    },
  );

  it('uses provider verification rather than locally decoded identity', async () => {
    const forged = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
      JSON.stringify({ sub: userId }),
    ).toString('base64url')}.unsigned`;
    state.getUser.mockResolvedValue({
      data: { user: null },
      error: { status: 401, code: 'bad_jwt' },
    });
    await expect(createVerifiedBearerDatabase(forged)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it.each([500, 429, 408, 0])(
    'preserves provider outage/rate-limit status %s as an availability error',
    async (status) => {
      state.getUser.mockResolvedValue({
        data: { user: null },
        error: { status },
      });
      await expect(createVerifiedBearerDatabase(token)).rejects.toMatchObject({
        code: 'INTERNAL_ERROR',
      });
    },
  );

  it('does not turn a transport exception into an expired session', async () => {
    state.getUser.mockRejectedValue(new Error('private provider detail'));
    await expect(createVerifiedBearerDatabase(token)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
  });
});
