import { beforeEach, describe, it, expect, vi } from 'vitest';
import { businessCard } from './whatsapp-business-card';

const fake = vi.hoisted(() => ({
  send: vi.fn(),
  log: vi.fn(),
  read: vi.fn(),
  allowed: true,
}));
vi.mock('@/lib/whatsapp-apk', () => import('./whatsapp-apk'));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({ from: fake.read, rpc: fake.log }),
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: {},
  validSameOrigin: () => true,
  graphRequest: fake.send,
  getConnection: async () => ({ id: 'line', phone_number_id: 'phone' }),
  whatsappContext: async () => ({
    organizationId: 'org',
    userId: 'user',
    client: { rpc: async () => ({ data: fake.allowed }) },
  }),
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: () => ({ body: {}, status: 500 }),
}));
vi.mock(
  '@/lib/whatsapp-rich-messages',
  () => import('./whatsapp-rich-messages'),
);
import { POST } from '../app/api/whatsapp/messages/route';

const parent = '00000000-0000-4000-8000-000000000012';
const to = '+15555550199';
const send = (body: Record<string, unknown>) =>
  POST(
    new Request('https://example.org/api/whatsapp/messages', {
      method: 'POST',
      body: JSON.stringify({
        to,
        messageType: 'text',
        body: 'Hello',
        replyToId: parent,
        ...body,
      }),
    }),
  );
describe('quoted messages', () => {
  beforeEach(() => {
    fake.allowed = true;
    fake.send.mockReset().mockResolvedValue({ messages: [{ id: 'sent' }] });
    fake.log.mockReset().mockResolvedValue({ data: 'saved' });
    fake.read.mockReset().mockImplementation((table: string) => {
      const filter: Record<string, string> = {};
      return {
        select() {
          return this;
        },
        eq(k: string, v: string) {
          filter[k] = v;
          return this;
        },
        async maybeSingle() {
          const scoped =
            filter.organization_id === 'org' && filter.connection_id === 'line';
          const data =
            table === 'whatsapp_contacts' && filter.wa_id === '15555550199'
              ? { id: 'contact' }
              : table === 'whatsapp_messages' &&
                  filter.contact_id === 'contact' &&
                  filter.id === parent
                ? { provider_message_id: 'original', status: 'received' }
                : null;
          return { data: scoped ? data : null };
        },
      };
    });
  });
  it('resolves the parent in this chat before sending the Meta context and saving the quote', async () => {
    expect((await send({})).status).toBe(202);
    expect(JSON.parse(fake.send.mock.calls[0]![2].body)).toMatchObject({
      context: { message_id: 'original' },
      text: { body: 'Hello' },
    });
    expect(fake.log).toHaveBeenCalledWith(
      'whatsapp_log_quoted_reply',
      expect.objectContaining({ p_parent_id: parent, p_provider_id: 'sent' }),
    );
  });
  it('rejects another recipient, a raw ID or a closed reply window without sending', async () => {
    expect((await send({ to: '+15555550198' })).status).toBe(409);
    expect((await send({ replyToId: 'provider-id' })).status).toBe(400);
    fake.allowed = false;
    expect((await send({})).status).toBe(400);
    expect(fake.send).not.toHaveBeenCalled();
  });
  it('keeps the same quote with a document and omits context on an ordinary message', async () => {
    expect(
      (
        await send({
          body: undefined,
          messageType: 'media',
          mediaId: 'sample',
          mediaType: 'document',
        })
      ).status,
    ).toBe(202);
    expect(
      JSON.parse(fake.send.mock.calls[0]![2].body).context.message_id,
    ).toBe('original');
    expect((await send({ replyToId: undefined })).status).toBe(202);
    expect(JSON.parse(fake.send.mock.calls[1]![2].body)).not.toHaveProperty(
      'context',
    );
  });
  it('accepts explicit links and phone actions while rejecting unsafe destinations', () => {
    const card = businessCard({
      buttons: [
        { text: 'Phone', type: 'PHONE_NUMBER', phone_number: '+15555550199' },
        { text: 'Page', url: 'https://example.org/view' },
        { text: 'Invalid', url: 'javascript:alert(1)' },
        { url: 'https://example.org/{{1}}' },
        { url: 'https://account@example.org/' },
        { type: 'quick_reply', payload: 'https://example.org' },
      ],
    });
    expect(card.actions.map((a) => a.href)).toEqual([
      'tel:+15555550199',
      'https://example.org/view',
    ]);
  });
});
