import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signIn = vi.hoisted(() => vi.fn());
vi.mock('@business-os/auth/actions', () => ({ signIn }));
vi.mock('@business-os/auth/origin', () => ({
  publicAuthOrigin: () => 'https://sghomesinterior.in',
}));
import { POST } from './route';

const origin = 'https://sghomesinterior.in';
function send(body: unknown, headers: Record<string, string> = {}) {
  const json = JSON.stringify(body);
  return POST(
    new Request(origin + '/auth/android/password', {
      method: 'POST',
      body: json,
      headers: {
        origin,
        'content-type': 'application/json',
        'content-length': String(new TextEncoder().encode(json).length),
        ...headers,
      },
    }),
  );
}
const input = { email: 'staff@example.invalid', password: 'fixture-1234' };
describe('Android password endpoint', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    signIn.mockReset();
    vi.stubEnv('APP_ORIGIN', origin);
  });
  it('rejects cross-origin forms before auth', async () => {
    for (const headers of [
      { origin: 'https://example.invalid' },
      { 'sec-fetch-site': 'cross-site' },
    ]) {
      expect(
        (await send(input, headers as Record<string, string>)).status,
      ).toBe(403);
    }
    expect(signIn).not.toHaveBeenCalled();
  });
  it('rejects invalid payloads', async () => {
    expect((await send({ email: 42 })).status).toBe(400);
    expect((await send(input, { 'content-type': 'text/plain' })).status).toBe(
      400,
    );
    expect((await send(input, { 'content-length': '4097' })).status).toBe(400);
    expect(signIn).not.toHaveBeenCalled();
  });
  it('returns only the business destination and no reusable secrets', async () => {
    signIn.mockResolvedValue({ authenticated: true, clientPortal: false });
    const response = await send({ ...input, loginAudience: 'client' });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ destination: '/dashboard' });
    expect(signIn.mock.calls[0]?.[1].get('loginAudience')).toBeNull();
  });
  it('does not return service details or admit client-only users', async () => {
    signIn.mockResolvedValueOnce({ message: 'private reason' });
    const failed = await send(input);
    expect(failed.status).toBe(401);
    expect(await failed.text()).not.toContain('private reason');
    signIn.mockResolvedValueOnce({ authenticated: true, clientPortal: true });
    expect((await send(input)).status).toBe(403);
  });
});
