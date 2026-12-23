import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { r2MediaPutRetained } from './[id]/site/r2-media';

const key =
  'site/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333';
const bytes = Buffer.from([255, 216, 255, 217]);
const fetch = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('BUSINESS_OS_R2_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_R2_ACCOUNT_ID', 'a'.repeat(32));
  vi.stubEnv('BUSINESS_OS_R2_ACCESS_KEY_ID', 'test-access');
  vi.stubEnv('BUSINESS_OS_R2_SECRET_ACCESS_KEY', 'test-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const methods = () => fetch.mock.calls.map(([, init]) => init.method);

describe('retained inspection R2 object preservation', () => {
  it('validates bytes then performs PUT and HEAD without deleting the stable object', async () => {
    fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
    fetch.mockResolvedValueOnce(
      new Response(null, {
        status: 200,
        headers: { 'content-length': '4', 'content-type': 'image/jpeg' },
      }),
    );
    await r2MediaPutRetained(key, bytes, 'image/jpeg');
    expect(methods()).toEqual(['PUT', 'HEAD']);
    expect(fetch.mock.calls[0]![1].body).toEqual(new Uint8Array(bytes));
  });
  it.each(['PUT', 'HEAD'] as const)(
    'never deletes after uncertain %s delivery',
    async (phase) => {
      if (phase === 'HEAD')
        fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
      fetch.mockRejectedValueOnce(Error('Delivery uncertain'));
      await expect(
        r2MediaPutRetained(key, bytes, 'image/jpeg'),
      ).rejects.toThrow(/uncertain/);
      expect(methods()).toEqual(phase === 'PUT' ? ['PUT'] : ['PUT', 'HEAD']);
    },
  );
  it.each([
    new Response(null, { status: 503 }),
    new Response(null, { status: 200, headers: { 'content-length': '3' } }),
    new Response(null, {
      status: 200,
      headers: { 'content-length': '4', 'content-type': 'image/png' },
    }),
  ])(
    'holds a failed HEAD verification and preserves the original stable key %#',
    async (head) => {
      fetch
        .mockResolvedValueOnce(new Response(null, { status: 200 }))
        .mockResolvedValueOnce(head);
      await expect(
        r2MediaPutRetained(key, bytes, 'image/jpeg'),
      ).rejects.toThrow(/not confirmed/);
      expect(methods()).toEqual(['PUT', 'HEAD']);
    },
  );
  it('does not upload bytes with a mismatched MIME or use an unrelated object path', async () => {
    await expect(r2MediaPutRetained(key, bytes, 'image/png')).rejects.toThrow(
      /content does not match/,
    );
    await expect(
      r2MediaPutRetained('../private', bytes, 'image/jpeg'),
    ).rejects.toThrow(/Invalid R2/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
