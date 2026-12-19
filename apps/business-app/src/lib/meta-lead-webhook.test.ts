import { createHmac } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  record: vi.fn(),
  process: vi.fn(),
}));

vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/meta-leads', () => ({
  metaLeadConfig: () => ({ appSecret: 'test-only-secret' }),
  recordMetaLeadDelivery: mocks.record,
  processMetaLead: mocks.process,
}));

import { POST } from '../app/api/webhooks/meta-leads/route';

const change = {
  field: 'leadgen',
  value: { leadgen_id: '123456', form_id: '654321' },
};
const envelope = {
  object: 'page',
  entry: [{ id: '111111', changes: [change, change] }],
};

function request(value: unknown, signed = true) {
  const body = JSON.stringify(value);
  const signature = createHmac('sha256', 'test-only-secret')
    .update(body)
    .digest('hex');
  return new Request('https://example.test/api/webhooks/meta-leads', {
    method: 'POST',
    body,
    headers: { 'x-hub-signature-256': signed ? 'sha256=' + signature : '' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.record.mockResolvedValue(true);
  mocks.process.mockResolvedValue({ status: 'imported' });
});

it('does not acknowledge an event until its receipt is saved', async () => {
  mocks.record.mockRejectedValue(new Error('database unavailable'));
  expect((await POST(request(envelope))).status).toBe(503);
  expect(mocks.after).not.toHaveBeenCalled();
});

it('records a repeated event once before scheduling its processing', async () => {
  const response = await POST(request(envelope));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ received: true, deliveries: 1 });
  expect(mocks.record).toHaveBeenCalledExactlyOnceWith({
    pageId: '111111',
    formId: '654321',
    leadgenId: '123456',
  });
  expect(mocks.process).not.toHaveBeenCalled();
  expect(mocks.after).toHaveBeenCalledTimes(1);
  await mocks.after.mock.calls[0]![0]();
  expect(mocks.process).toHaveBeenCalledExactlyOnceWith({
    leadgenId: '123456',
    formId: '654321',
    notify: true,
  });
});

it('retries transient failures during deferred processing', async () => {
  mocks.process.mockRejectedValueOnce(new Error('temporary failure'));
  expect((await POST(request(envelope))).status).toBe(200);
  await mocks.after.mock.calls[0]![0]();
  expect(mocks.process).toHaveBeenCalledTimes(2);
});

it('ignores disconnected pages and does not schedule work', async () => {
  mocks.record.mockResolvedValue(false);
  const response = await POST(request(envelope));
  expect(await response.json()).toEqual({ received: true, deliveries: 0 });
  expect(mocks.after).not.toHaveBeenCalled();
});

it('rejects unsigned or null payloads without recording anything', async () => {
  expect((await POST(request(envelope, false))).status).toBe(403);
  expect((await POST(request(null))).status).toBe(400);
  expect(mocks.record).not.toHaveBeenCalled();
});
