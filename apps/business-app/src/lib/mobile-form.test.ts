import { afterEach, expect, it, vi } from 'vitest';
import { queueOnPhone, saveOnPhone } from './mobile-form';

afterEach(() => vi.unstubAllGlobals());

it('preserves a complete long quotation conditions payload in one explicit local command', async () => {
  const queue = vi.fn(async () => ({ queued: true }));
  vi.stubGlobal('window', {
    businessPhoneOffline: () => true,
    businessPhoneEdit: queue,
  });
  const conditions = {
    kind: 'terms',
    customerNotes: 'Saved note '.repeat(900),
    internalNotes: 'Private note '.repeat(700),
  };
  const record = '11111111-1111-4111-8111-111111111111';
  const result = await queueOnPhone(
    'quote',
    { version: 8, conditions },
    record,
  );
  expect(result).toBe('Saved on phone. Pending sync and server approval.');
  expect(queue).toHaveBeenCalledExactlyOnceWith({
    kind: 'cmd_quote',
    record,
    version: 0,
    patch: { payload: JSON.stringify({ version: 8, conditions }) },
  });
});

it('keeps other command limits and rejects an oversized quote without submitting or falling through', async () => {
  const queue = vi.fn(async () => ({ queued: true }));
  vi.stubGlobal('window', {
    businessPhoneOffline: () => true,
    businessPhoneEdit: queue,
  });
  expect(
    await queueOnPhone('log_contact', { notes: 'x'.repeat(10001) }),
  ).toContain('larger form');
  expect(
    await queueOnPhone('quote', { conditions: { note: 'x'.repeat(300001) } }),
  ).toContain('larger form');
  expect(queue).not.toHaveBeenCalled();
});

it('does not claim a saved quotation when its native acknowledgement is missing or conflicted', async () => {
  const queue = vi.fn(async () => ({ queued: false, reason: 'pending' }));
  vi.stubGlobal('window', {
    businessPhoneOffline: () => true,
    businessPhoneEdit: queue,
  });
  expect(
    await queueOnPhone('quote', { version: 8, conditions: {} }, 'existing'),
  ).toContain('pending');
  queue.mockResolvedValue({ queued: false, reason: 'unknown' });
  expect(
    await queueOnPhone('quote', { version: 8, conditions: {} }, 'existing'),
  ).toBe('Check pending changes before submitting again.');
});

const saveLead = () =>
  saveOnPhone(
    'leads',
    { id: 'record', version: 3 },
    { name: true },
    { name: 'Test' },
  );

it('keeps online actions available but blocks offline fallback without storage', async () => {
  vi.stubGlobal('window', { businessPhoneOffline: () => false });
  expect(saveLead()).toBeNull();
  expect(queueOnPhone('request_materials', {})).toBeNull();
  vi.stubGlobal('window', { businessPhoneOffline: () => true });
  expect(await saveLead()).toContain('storage unavailable');
  expect(await queueOnPhone('request_materials', {})).toContain(
    'storage unavailable',
  );
});

it('treats missing, rejected and malformed bridge replies as unconfirmed', async () => {
  for (const reply of [
    () => null,
    () => {
      throw Error('bridge');
    },
    async () => {
      throw Error('timeout');
    },
    async () => ({ queued: 'false' }),
  ]) {
    const queue = vi.fn(() => reply());
    const confirmed = vi.fn();
    vi.stubGlobal('window', {
      businessPhoneOffline: () => true,
      businessPhoneEdit: queue,
    });
    expect(await saveLead()).toContain('unconfirmed');
    expect(
      await queueOnPhone('request_materials', {}, 'request', confirmed),
    ).toContain('Check pending');
    expect(confirmed).not.toHaveBeenCalled();
    expect(queue).toHaveBeenCalledTimes(2);
  }
});
