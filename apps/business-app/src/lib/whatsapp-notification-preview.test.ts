import { expect, it, vi, afterEach } from 'vitest';
import { GET } from '../app/api/whatsapp/notification-preview/route';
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
  whatsappContext: async () => ({ organizationId: 'org', userId: 'user' }),
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: () => ({ status: 500, body: {} }),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
const connectionId = '214dda3f-28d3-4330-beb8-286276012067';
const request = (kind: string) =>
  new Request(
    'https://example.test/api/whatsapp/notification-preview?' +
      new URLSearchParams({ kind, connectionId, eventId: 'event' }),
  );
const contact = { id: 'contact', display_name: 'Alex', wa_id: '15555550100' };
it('scopes inbound text and the recipient to the active business and connection', async () => {
  query.maybeSingle
    .mockResolvedValueOnce({
      data: {
        message_type: 'text',
        contact_id: 'contact',
        body: '  Hello\n there  ',
      },
    })
    .mockResolvedValueOnce({ data: contact });
  const response = await GET(request('message'));
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({
    title: 'Alex',
    body: 'Hello there',
    waId: contact.wa_id,
    contactId: 'contact',
    mobileScope: 'user:org',
  });
  expect(
    query.eq.mock.calls.filter(
      ([field, value]) => field === 'organization_id' && value === 'org',
    ),
  ).toHaveLength(2);
  expect(
    query.eq.mock.calls.filter(
      ([field, value]) => field === 'connection_id' && value === connectionId,
    ),
  ).toHaveLength(2);
  expect(query.eq).toHaveBeenCalledWith('direction', 'inbound');
  expect(query.eq).toHaveBeenCalledWith('id', contact.id);
});
it('provides the caller name or falls back to their number', async () => {
  for (const data of [contact, null]) {
    query.maybeSingle
      .mockResolvedValueOnce({ data: { customer_wa_id: contact.wa_id } })
      .mockResolvedValueOnce({ data });
    const result = await (await GET(request('call'))).json();
    expect(result.title).toBe(data ? 'Alex' : '+' + contact.wa_id);
    expect(query.eq).toHaveBeenCalledWith('direction', 'USER_INITIATED');
    expect(query.eq).toHaveBeenCalledWith('wa_id', contact.wa_id);
  }
});
it('does not expose a missing or expired message', async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null });
  const response = await GET(request('message'));
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({});
});
it('returns a media label without exposing the raw payload', async () => {
  query.maybeSingle
    .mockResolvedValueOnce({
      data: {
        message_type: 'image',
        contact_id: 'contact',
        body: 'private-media-id',
      },
    })
    .mockResolvedValueOnce({ data: contact });
  expect((await (await GET(request('message'))).json()).body).toBe('Photo');
});
