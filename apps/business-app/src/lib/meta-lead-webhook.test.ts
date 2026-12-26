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

it('bounds deferred retries and logs only receipt identifiers', async () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const privateDetail = 'synthetic-private-provider-detail';

  try {
    mocks.process.mockRejectedValue(
      new Error('Provider response includes ' + privateDetail),
    );

    const response = await POST(request(envelope));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      received: true,
      deliveries: 1,
    });
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.process).not.toHaveBeenCalled();

    const processing = mocks.after.mock.calls[0]![0]();
    await vi.runAllTimersAsync();
    await processing;

    expect(mocks.process).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Meta lead processing remains pending',
      {
        pageId: '111111',
        formId: '654321',
        leadgenId: '123456',
      },
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(privateDetail);
  } finally {
    vi.useRealTimers();
    log.mockRestore();
  }
});

it('retries the full batch after a partial receipt failure', async () => {
  const secondChange = {
    field: 'leadgen',
    value: { leadgen_id: '123457', form_id: '654321' },
  };
  const batch = {
    object: 'page',
    entry: [{ id: '111111', changes: [change, secondChange] }],
  };
  const firstDelivery = {
    pageId: '111111',
    formId: '654321',
    leadgenId: '123456',
  };
  const secondDelivery = {
    pageId: '111111',
    formId: '654321',
    leadgenId: '123457',
  };

  mocks.record
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(new Error('Synthetic receipt storage failure'))
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true);

  const failed = await POST(request(batch));
  expect(failed.status).toBe(503);
  expect(await failed.text()).toBe('Unavailable');
  expect(mocks.record).toHaveBeenCalledTimes(2);
  expect(mocks.record).toHaveBeenNthCalledWith(1, firstDelivery);
  expect(mocks.record).toHaveBeenNthCalledWith(2, secondDelivery);
  expect(mocks.after).not.toHaveBeenCalled();
  expect(mocks.process).not.toHaveBeenCalled();

  const retried = await POST(request(batch));
  expect(retried.status).toBe(200);
  expect(await retried.json()).toEqual({
    received: true,
    deliveries: 2,
  });
  expect(mocks.record).toHaveBeenCalledTimes(4);
  expect(mocks.record).toHaveBeenNthCalledWith(3, firstDelivery);
  expect(mocks.record).toHaveBeenNthCalledWith(4, secondDelivery);
  expect(mocks.after).toHaveBeenCalledTimes(1);
  expect(mocks.process).not.toHaveBeenCalled();

  await mocks.after.mock.calls[0]![0]();
  expect(mocks.process).toHaveBeenCalledTimes(2);
  expect(mocks.process).toHaveBeenNthCalledWith(1, {
    leadgenId: '123456',
    formId: '654321',
    notify: true,
  });
  expect(mocks.process).toHaveBeenNthCalledWith(2, {
    leadgenId: '123457',
    formId: '654321',
    notify: true,
  });
});
