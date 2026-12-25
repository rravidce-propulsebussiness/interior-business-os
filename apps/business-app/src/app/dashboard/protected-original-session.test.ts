import { describe, it, expect, vi } from 'vitest';
import { companySettingsTargetSchema } from './settings/company-settings-schema';
import {
  openProtectedOriginalSaved,
  openProtectedOriginalSession,
} from './protected-original-session';
import {
  archive,
  historyReply,
  listReply,
  originalDone,
  originalReview,
  originalView,
} from './protected-original.test-fixtures';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
describe('protected original read sessions', () => {
  it('opens one original without any list, receipt, write or HTTP action', async () => {
    const value = originalView('branding'),
      exchange = vi.fn().mockResolvedValue(value);
    const session = await openProtectedOriginalSession(value.ref, { exchange });
    expect(exchange.mock.calls).toEqual([[{ action: 'read', ref: value.ref }]]);
    expect(Object.keys(session).sort()).toEqual([
      'checkReceipt',
      'close',
      'history',
      'read',
      'view',
    ]);
    const copy = session.view;
    if (copy.values && 'defaultTerms' in copy.values)
      copy.values.defaultTerms = 'not the original';
    expect(session.view.values).toEqual(value.values);
  });
  it('pins a cloned ref before waiting and never adopts the caller’s edited source menu', async () => {
    const value = originalView(),
      input = structuredClone(value.ref),
      wait = deferred<unknown>();
    const exchange = vi.fn<
      (request: Record<string, unknown>) => Promise<unknown>
    >(() => wait.promise);
    const opening = openProtectedOriginalSession(input, { exchange });
    input.sourceMenu = 'f'.repeat(64);
    wait.resolve(value);
    const session = await opening;
    expect(exchange.mock.calls[0]?.[0]).toEqual({
      action: 'read',
      ref: value.ref,
    });
    expect(session.view.ref.sourceMenu).toBe(value.ref.sourceMenu);
  });
  it('only checks a receipt on explicit request using the original ref and token', async () => {
    const review = originalReview('cash'),
      done = originalDone('cash');
    const exchange = vi
      .fn()
      .mockResolvedValueOnce(review)
      .mockResolvedValueOnce({ ...review, receiptRequested: true })
      .mockResolvedValueOnce(done);
    const session = await openProtectedOriginalSession(review.ref, {
      exchange,
    });
    expect(exchange).toHaveBeenCalledTimes(1);
    await session.checkReceipt();
    expect(exchange.mock.calls[1]?.[0]).toEqual({
      action: 'checkReceipt',
      ref: review.ref,
      token: review.token,
    });
    expect(session.view.status).toBe('review');
    await session.read();
    expect(session.view.receipt).toEqual(done.receipt);
    await expect(session.checkReceipt()).rejects.toThrow('Reopen');
    expect(exchange).toHaveBeenCalledTimes(3);
  });
  it('never retries a lost receipt response or dispatches the original command', async () => {
    const review = originalReview(),
      exchange = vi
        .fn()
        .mockResolvedValueOnce(review)
        .mockRejectedValueOnce(Error('response lost'));
    const session = await openProtectedOriginalSession(review.ref, {
      exchange,
    });
    await expect(session.checkReceipt()).rejects.toThrow('not confirmed');
    await expect(session.read()).rejects.toThrow();
    await expect(session.checkReceipt()).rejects.toThrow();
    expect(() => session.view).toThrow();
    expect(exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'checkReceipt',
    ]);
    const reopened = await openProtectedOriginalSession(review.ref, {
      exchange: vi.fn().mockResolvedValue(originalDone()),
    });
    expect(reopened.view.status).toBe('done');
  });
  it('does not queue duplicate receipt checks while the first response is pending', async () => {
    const review = originalReview(),
      pending = deferred<unknown>();
    const exchange = vi
      .fn()
      .mockResolvedValueOnce(review)
      .mockImplementationOnce(() => pending.promise);
    const session = await openProtectedOriginalSession(review.ref, {
      exchange,
    });
    const first = session.checkReceipt();
    await expect(session.checkReceipt()).rejects.toThrow('Reopen');
    pending.resolve({ ...review, receiptRequested: true });
    await first;
    expect(exchange).toHaveBeenCalledTimes(2);
  });
  it.each(['ref', 'values', 'target', 'submissionId'] as const)(
    'holds a receipt reply that substitutes %s',
    async (field) => {
      const review = originalReview();
      const changed = structuredClone(originalDone());
      if (field === 'ref') changed.ref.sourceMenu = 'f'.repeat(64);
      if (field === 'values')
        Object.assign(changed.values!, { tradeName: 'Other command' });
      if (field === 'target') {
        const target = companySettingsTargetSchema.parse(changed.target);
        changed.target = { ...target, version: target.version + 1 };
      }
      if (field === 'submissionId')
        changed.submissionId = '99999999-9999-4999-8999-999999999999';
      const exchange = vi
        .fn()
        .mockResolvedValueOnce(review)
        .mockResolvedValueOnce({ ...changed, receiptRequested: true });
      const session = await openProtectedOriginalSession(review.ref, {
        exchange,
      });
      await expect(session.checkReceipt()).rejects.toThrow('not confirmed');
      expect(() => session.view).toThrow();
    },
  );
  it('rejects valid-looking raw replacement during an explicit status read', async () => {
    const value = originalView(),
      changed = originalView();
    Object.assign(changed.values!, { tradeName: 'New workspace text' });
    const exchange = vi
      .fn()
      .mockResolvedValueOnce(value)
      .mockResolvedValueOnce(changed);
    const session = await openProtectedOriginalSession(value.ref, { exchange });
    await expect(session.read()).rejects.toThrow();
    await expect(session.history()).rejects.toThrow();
    expect(exchange).toHaveBeenCalledTimes(2);
  });
  it('drops an in-flight read after access revocation closes its reader', async () => {
    const value = originalReview(),
      pending = deferred<unknown>();
    const exchange = vi
      .fn()
      .mockResolvedValueOnce(value)
      .mockImplementationOnce(() => pending.promise);
    const session = await openProtectedOriginalSession(value.ref, { exchange });
    const request = session.read();
    await Promise.resolve();
    session.close();
    pending.resolve(originalDone());
    await expect(request).rejects.toThrow();
    expect(() => session.view).toThrow();
  });
  it('requires reopening after the native owner or generation guard rejects a read', async () => {
    const value = originalView(),
      exchange = vi
        .fn()
        .mockResolvedValueOnce(value)
        .mockRejectedValueOnce(Error('The account or generation changed'));
    const session = await openProtectedOriginalSession(value.ref, { exchange });
    await expect(session.history()).rejects.toThrow('changed');
    await expect(session.read()).rejects.toThrow();
    expect(exchange).toHaveBeenCalledTimes(2);
  });
  it('keeps history pagination bound to the original and rejects duplicate archive identities', async () => {
    const value = originalView(),
      item = archive(),
      cursor = 'snapshot:offset:4';
    const exchange = vi
      .fn()
      .mockResolvedValueOnce(value)
      .mockResolvedValueOnce(historyReply(value, [item], cursor))
      .mockResolvedValueOnce(historyReply(value, [item]));
    const session = await openProtectedOriginalSession(value.ref, { exchange });
    expect((await session.history()).nextCursor).toBe(cursor);
    await expect(session.history(cursor)).rejects.toThrow();
    expect(exchange.mock.calls[2]?.[0]).toEqual({
      action: 'history',
      ref: value.ref,
      cursor,
    });
  });
  it('passes opaque list cursors unchanged and rejects invented continuations before native access', async () => {
    const first = originalView(),
      second = originalView('cash'),
      cursor = 'generation/inventory:4';
    const exchange = vi
      .fn()
      .mockResolvedValueOnce(listReply(first, cursor))
      .mockResolvedValueOnce(listReply(second));
    const saved = openProtectedOriginalSaved({ exchange });
    expect(exchange).not.toHaveBeenCalled();
    expect((await saved.read()).items[0]?.ref).toEqual(first.ref);
    expect(() => saved.read('invented')).toThrow('Reopen');
    expect((await saved.read(cursor)).items[0]?.ref).toEqual(second.ref);
    expect(exchange.mock.calls).toEqual([
      [{ action: 'list' }],
      [{ action: 'list', cursor }],
    ]);
  });
  it('rejects a repeated cursor or old-source identity instead of mixing list snapshots', async () => {
    const value = originalView(),
      exchange = vi
        .fn()
        .mockResolvedValueOnce(listReply(value, 'page:4'))
        .mockResolvedValueOnce(listReply(value, 'page:4'));
    const saved = openProtectedOriginalSaved({ exchange });
    await saved.read();
    await expect(saved.read('page:4')).rejects.toThrow();
    saved.close();
  });
});
