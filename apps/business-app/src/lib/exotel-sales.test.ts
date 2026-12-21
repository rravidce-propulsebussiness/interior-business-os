import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  credentials,
  exotelRequest,
  indianLine,
  openAccount,
  salesCallBody,
  sealAccount,
} from './exotel-sales';

const testAccount = credentials.parse({
  region: 'india',
  sid: 'demo',
  key: 'fixture',
  token: 'example',
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe('Business telephone', () => {
  it('normalizes local and international incoming business numbers', () => {
    expect(indianLine('040 1234 5678')).toBe('914012345678');
    expect(indianLine('+91 40 12345678')).toBe('914012345678');
    expect(indianLine('text')).toBe('');
  });
  it('keeps saved credentials encrypted and bound to their organisation and line', () => {
    vi.stubEnv('WHATSAPP_TOKEN_ENCRYPTION_KEY', 'af'.repeat(32));
    const value = sealAccount(testAccount, 'company:one');
    expect(value).not.toContain('example');
    expect(openAccount(value, 'company:one')).toEqual(testAccount);
    expect(() => openAccount(value, 'company:two')).toThrow();
  });
  it('only requests a notice with recording and calls the agent first', () => {
    const make = (on: boolean) =>
      salesCallBody(
        '919000000001',
        '919000000002',
        '914012345678',
        on,
        'https://test.invalid',
      );
    expect(Object.fromEntries(make(true))).toMatchObject({
      Record: 'true',
      From: '+919000000001',
      To: '+919000000002',
      CallerId: '+914012345678',
      StartPlaybackToNew: 'Both',
      StartPlaybackValueNew:
        'https://test.invalid/api/whatsapp/voice/business/notice',
    });
    expect(make(false).get('Record')).toBe('false');
    expect(make(false).has('StartPlaybackValueNew')).toBe(false);
    expect(() =>
      salesCallBody(
        '919000000001',
        '919000000001',
        '914012345678',
        true,
        'https://test.invalid',
      ),
    ).toThrow();
  });
  it('separates credential verification from calls and does not retry an ambiguous request', async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ Balance: 0 }))
      .mockResolvedValueOnce(Response.json({ Call: { Sid: 'demo' } }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    vi.stubGlobal('fetch', mock);
    expect(await exotelRequest(testAccount)).toBe(true);
    expect(mock).toHaveBeenNthCalledWith(
      1,
      'https://api.in.exotel.com/v1/Accounts/demo/Balance.json',
      expect.objectContaining({ method: 'GET', redirect: 'error' }),
    );
    expect(await exotelRequest(testAccount, new URLSearchParams())).toBe(true);
    expect(await exotelRequest(testAccount, new URLSearchParams())).toBe(false);
    expect(mock).toHaveBeenCalledTimes(3);
  });
});

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({ rpc }),
}));
describe('Exotel incoming Passthru', () => {
  it('only chooses the recording branch for an explicit positive decision', async () => {
    const { POST } =
      await import('../app/api/whatsapp/voice/business/incoming/route');
    const url =
      'https://example.invalid/api/whatsapp/voice/business/incoming?route=00000000-0000-4000-8000-000000000001';
    const invoke = () =>
      POST(
        new Request(url, {
          method: 'POST',
          body: new URLSearchParams({
            CallTo: '04012345678',
            CallSid: 'test-incoming',
          }),
        }),
      );
    rpc
      .mockResolvedValueOnce({ data: { record: true } })
      .mockResolvedValueOnce({ data: { record: false } })
      .mockRejectedValueOnce(new Error('offline'));
    expect((await invoke()).status).toBe(200);
    expect((await invoke()).status).toBe(302);
    expect((await invoke()).status).toBe(302);
    expect(
      (await POST(new Request(url, { method: 'POST', body: 'unknown' })))
        .status,
    ).toBe(302);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
