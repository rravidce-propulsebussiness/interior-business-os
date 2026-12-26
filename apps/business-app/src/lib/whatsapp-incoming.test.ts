vi.mock('server-only', () => ({}));
import { expect, it, vi, afterEach } from 'vitest';
import { GET } from '../app/api/whatsapp/calling/incoming/route';
const query = vi.hoisted(() => ({
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  gt: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
}));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => query,
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: { 'Cache-Control': 'private, no-store' },
  whatsappContext: async () => ({
    organizationId: 'org',
    access: { line: 'connection' },
  }),
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: () => ({ status: 500, body: {} }),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
it('returns only the active organization’s unclaimed incoming offer and remaining seconds in milliseconds', async () => {
  vi.useFakeTimers();
  query.maybeSingle.mockResolvedValue({
    data: {
      connection_id: 'connection',
      provider_call_id: 'offer',
      started_at: new Date(Date.now() - 20000).toISOString(),
      customer_wa_id: 'private',
    },
  });
  const result = await GET();
  expect(query.eq).toHaveBeenCalledWith('organization_id', 'org');
  expect(query.eq).toHaveBeenCalledWith('connection_id', 'connection');
  expect(query.eq).toHaveBeenCalledWith('status', 'ringing');
  expect(query.eq).toHaveBeenCalledWith('direction', 'USER_INITIATED');
  expect(query.is).toHaveBeenCalledWith('assigned_user_id', null);
  expect(query.is).toHaveBeenCalledWith('ended_at', null);
  expect(result.headers.get('cache-control')).toContain('no-store');
  expect(await result.json()).toEqual({
    call: { connection: 'connection', id: 'offer', remaining: 40000 },
  });
});
it('does not revive a call that expired during database access', async () => {
  query.maybeSingle.mockResolvedValue({
    data: { started_at: new Date(Date.now() - 61000).toISOString() },
  });
  expect(await (await GET()).json()).toEqual({ call: null });
});
