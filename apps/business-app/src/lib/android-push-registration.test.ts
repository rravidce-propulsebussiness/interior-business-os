import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/whatsapp/calling/android-push/route';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  user: vi.fn(),
  credentials: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  delete: vi.fn(),
  maybeSingle: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  whatsappContext: mocks.context,
  validSameOrigin: () => true,
  privateHeaders: { 'Cache-Control': 'private, no-store' },
}));
vi.mock('@/lib/android-push-config', () => ({
  androidPushCredentials: mocks.credentials,
}));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => mocks,
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: () => ({ status: 500, body: { message: 'Unavailable' } }),
}));
const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const token = 'example_registration_token';
const request = (action: string) =>
  new Request('https://example.test/api/whatsapp/calling/android-push', {
    method: 'POST',
    body: JSON.stringify({ action, token }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  for (const fn of [mocks.from, mocks.select, mocks.eq, mocks.delete])
    fn.mockReturnValue(mocks);
  mocks.context.mockResolvedValue({
    organizationId,
    client: { auth: { getUser: mocks.user } },
  });
  mocks.user.mockResolvedValue({ data: { user: { id: userId } } });
  mocks.credentials.mockReturnValue({ configured: true });
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.maybeSingle.mockResolvedValue({ data: { token }, error: null });
});

it.each(['subscribe', 'status', 'unsubscribe'])(
  '%s returns the authenticated identity needed for a safe phone session refresh',
  async (action) => {
    const response = await POST(request(action));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      subscribed: action !== 'unsubscribe',
      mobileScope: userId + ':' + organizationId,
    });
    if (action === 'subscribe') {
      expect(mocks.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: userId,
          organization_id: organizationId,
          token,
        }),
        { onConflict: 'token' },
      );
    } else expect(mocks.eq).toHaveBeenCalledWith('user_id', userId);
  },
);

it('never supplies a verified phone scope or registers a device without the authenticated user', async () => {
  mocks.user.mockResolvedValue({
    data: { user: null },
    error: new Error('expired'),
  });
  const response = await POST(request('subscribe'));
  expect(response.status).toBe(401);
  expect(await response.json()).not.toHaveProperty('mobileScope');
  expect(mocks.from).not.toHaveBeenCalled();
});
