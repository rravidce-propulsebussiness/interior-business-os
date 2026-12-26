import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  after: vi.fn(),
  graph: vi.fn(),
}));

vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/whatsapp-menu', () => import('./whatsapp-menu'));
vi.mock('@/lib/whatsapp-meta-error', () => import('./whatsapp-meta-error'));
vi.mock(
  '@/lib/whatsapp-webhook-routing',
  () => import('./whatsapp-webhook-routing'),
);
vi.mock('@/lib/android-push', () => ({ stopAndroidRing: vi.fn() }));
vi.mock('@/lib/meta-leads', () => ({ handleMetaLeadReply: async () => false }));
vi.mock('@/lib/whatsapp-construction-enquiry', () => ({
  handleConstructionEnquiry: async () => false,
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  getConnection: vi.fn(),
  graphRequest: mocks.graph,
}));
vi.mock('@/lib/whatsapp-call-push', () => ({
  sendIncomingCallPushes: vi.fn(),
  sendIncomingMessagePushes: vi.fn(),
}));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({
            data: [
              {
                id: 'connection',
                organization_id: 'organization',
                phone_number_id: '222222',
              },
            ],
          }),
        }),
      }),
      upsert: async () => ({ error: null }),
    }),
  }),
}));

import { POST } from '../app/api/webhooks/whatsapp/route';

function request(text: string) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '111111',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '222222' },
              messages: [
                {
                  id: 'inbound-message',
                  from: '919000000001',
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac('sha256', 'test-only-secret')
    .update(body)
    .digest('hex');
  return new Request('https://example.test/api/webhooks/whatsapp', {
    method: 'POST',
    body,
    headers: { 'x-hub-signature-256': 'sha256=' + signature },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('META_APP_SECRET', 'test-only-secret');
  mocks.rpc.mockResolvedValue({ error: null, data: null });
});
afterEach(() => vi.unstubAllEnvs());

it('returns a retryable error when automation matching fails', async () => {
  mocks.rpc.mockImplementation(async (name) =>
    name === 'whatsapp_automation_match'
      ? { error: { code: '503' } }
      : { data: null },
  );
  expect((await POST(request('hello'))).status).toBe(503);
  expect(mocks.graph).not.toHaveBeenCalled();
});

it.each(['STOP', 'START'])(
  'returns a retryable error when contact state cannot save %s',
  async (message) => {
    mocks.rpc.mockImplementation(async (name) =>
      name === 'whatsapp_contact_state'
        ? { error: { code: '503' } }
        : { data: null },
    );
    expect((await POST(request(message))).status).toBe(503);
    expect(mocks.graph).not.toHaveBeenCalled();
  },
);

it('acknowledges messages that do not match an automation', async () => {
  expect((await POST(request('hello'))).status).toBe(200);
  expect(mocks.graph).not.toHaveBeenCalled();
});

it.each(['STOP', 'START'])(
  'reapplies %s when the same message follows a failed contact write',
  async (message) => {
    let contactAttempts = 0;
    mocks.rpc.mockImplementation(async (name) => {
      if (name === 'whatsapp_contact_state') {
        contactAttempts++;
        return contactAttempts === 1
          ? { data: null, error: { code: '503' } }
          : { data: null, error: null };
      }
      return { data: null, error: null };
    });

    expect((await POST(request(message))).status).toBe(503);
    expect(contactAttempts).toBe(1);
    expect(mocks.graph).not.toHaveBeenCalled();

    const retried = await POST(request(message));
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({ received: true });
    expect(contactAttempts).toBe(2);

    const contactArgs = {
      p_organization_id: 'organization',
      p_connection_id: 'connection',
      p_wa_id: '919000000001',
      p_action: message === 'STOP' ? 'opt_out' : 'opt_in',
    };
    const contactCalls = mocks.rpc.mock.calls.filter(
      ([name]) => name === 'whatsapp_contact_state',
    );
    expect(contactCalls).toEqual([
      ['whatsapp_contact_state', contactArgs],
      ['whatsapp_contact_state', contactArgs],
    ]);

    const ingestCalls = mocks.rpc.mock.calls.filter(
      ([name]) => name === 'whatsapp_message_ingest',
    );
    expect(ingestCalls).toHaveLength(2);
    expect(ingestCalls[1]).toEqual(ingestCalls[0]);
    expect(
      mocks.rpc.mock.calls.some(
        ([name]) => name === 'whatsapp_automation_match',
      ),
    ).toBe(false);
    expect(mocks.graph).not.toHaveBeenCalled();
  },
);
