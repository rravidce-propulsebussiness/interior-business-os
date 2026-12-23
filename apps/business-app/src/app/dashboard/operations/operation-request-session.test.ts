import { describe, expect, it, vi } from 'vitest';
import {
  openOperationRequestHistory,
  openOperationRequestSaved,
  openOperationRequestSession,
} from './operation-request-session';
import { operationRequestCommand } from './operation-request-model';
import {
  requestIdentity,
  requestNativeView,
  requestSubmittedView,
  requestExactReceipt,
  requestCompleteValues,
  requestSecondLocalId,
} from './operation-request-ui.test-fixtures';
import type { OperationRequestView } from './operation-request-native';
import type { OperationRequestForm } from './operation-request-types';

function storage(initial = requestNativeView()) {
  let view = structuredClone(initial);
  const exchange = vi.fn<
    (request: Record<string, unknown>) => Promise<unknown>
  >(async (request) => {
    if (request.action === 'save') {
      const values = structuredClone(request.values) as OperationRequestForm;
      view = {
        ...view,
        token: 'b'.repeat(64),
        values,
        canSubmit: !!operationRequestCommand(
          view.operation,
          view.projectId,
          view.target,
          values,
          view.source,
          view.choices,
        ),
      };
    }
    if (request.action === 'submit')
      view = {
        ...view,
        token: 'c'.repeat(64),
        status: 'pending',
        canSave: false,
        canSubmit: false,
        submissionId: request.submission as string,
      };
    if (request.action === 'startFresh' || request.action === 'start')
      view = {
        ...view,
        token: 'd'.repeat(64),
        status: 'draft',
        source: structuredClone(view.currentSource!),
        choices: structuredClone(view.currentChoices),
        target: structuredClone(view.currentTarget!),
        values: structuredClone(request.values) as OperationRequestForm,
        conflict: false,
        canSave: true,
        canSubmit: false,
        canStartFresh: false,
        canStartCurrent: false,
        submissionId: null,
        receipt: null,
      };
    return structuredClone(view);
  });
  return {
    channel: { exchange },
    get view() {
      return structuredClone(view);
    },
    set(next: OperationRequestView) {
      view = structuredClone(next);
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
describe('retained request sessions', () => {
  it('clones each raw save before serialized waits and preserves A to B to A', async () => {
    const store = storage(),
      session = await openOperationRequestSession(
        requestIdentity(),
        store.channel,
      );
    const a = requestCompleteValues('request_create');
    await session.save(a);
    const hold = deferred<unknown>(),
      head = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      await hold.promise;
      return head(request);
    });
    const b = { ...a, reason: ' B  ' } as OperationRequestForm;
    const first = session.save(b),
      second = session.save(a);
    (b as { reason: string }).reason = 'caller overwrite';
    hold.resolve(undefined);
    await Promise.all([first, second]);
    expect(store.view.values).toEqual(a);
    expect(
      store.channel.exchange.mock.calls
        .filter(([r]) => r.action === 'save')
        .map(([r]) => (r.values as { reason: string }).reason),
    ).toEqual([
      (a as { reason: string }).reason,
      ' B  ',
      (a as { reason: string }).reason,
    ]);
  });
  it('allows independent creation records while earlier originals are pending', async () => {
    const firstStore = storage(),
      secondStore = storage({
        ...requestNativeView(),
        recordId: requestSecondLocalId,
      });
    const first = await openOperationRequestSession(
      requestIdentity(),
      firstStore.channel,
    );
    await first.save(requestCompleteValues('request_create'));
    await first.submit();
    const second = await openOperationRequestSession(
      { ...requestIdentity(), recordId: requestSecondLocalId },
      secondStore.channel,
    );
    const raw = {
      source_location_id: '',
      destination_location_id: '',
      reason: ' unfinished second ',
      items: [{ variant_id: '', unit: '', quantity: '1e' }],
    };
    await second.save(raw);
    expect(first.view.status).toBe('pending');
    expect(second.view.values).toEqual(raw);
    expect(first.view.recordId).not.toBe(second.view.recordId);
    await expect(first.startCurrent()).rejects.toThrow();
  });
  it('holds a lost submit response and recovers the exact original without another mutation', async () => {
    const store = storage(
      requestNativeView(
        'request_approve',
        requestCompleteValues('request_approve'),
      ),
    );
    const session = await openOperationRequestSession(
        requestIdentity('request_approve'),
        store.channel,
      ),
      head = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      await head(request);
      throw Error('reply lost');
    });
    await expect(session.submit()).rejects.toThrow('reply lost');
    await expect(session.submit()).rejects.toThrow('reopened');
    store.set({
      ...store.view,
      status: 'done',
      receipt: requestExactReceipt(store.view),
    });
    const reopened = await openOperationRequestSession(
      requestIdentity('request_approve'),
      store.channel,
    );
    expect(reopened.view.receipt?.values).toEqual(
      requestCompleteValues('request_approve'),
    );
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('quarantines a wrong save acknowledgment and refuses queued followups', async () => {
    const store = storage(),
      session = await openOperationRequestSession(
        requestIdentity(),
        store.channel,
      );
    store.channel.exchange.mockResolvedValueOnce({
      ...requestNativeView(),
      values: {
        ...requestCompleteValues('request_create'),
        reason: 'different',
      },
      canSubmit: true,
    });
    const save = session.save(requestCompleteValues('request_create')),
      next = session.save({
        ...requestCompleteValues('request_create'),
        reason: 'later',
      });
    await expect(save).rejects.toThrow('not confirmed');
    await expect(next).rejects.toThrow('reopened');
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'save'),
    ).toHaveLength(1);
  });
  it('pins complete source and choices when starting from an explicit refreshed source', async () => {
    const v = requestNativeView(
      'request_approve',
      requestCompleteValues('request_approve'),
    );
    v.currentSource!.target = {
      ...v.target,
      version: 3,
      context: v.target.context.replace(/a{32}$/, 'b'.repeat(32)),
    };
    v.currentSource!.items[0]!.approvedQuantity = '4.000000';
    v.currentTarget = structuredClone(v.currentSource!.target);
    v.currentValues = {
      items: [{ id: v.source.items[0]!.id, approved_quantity: '4.000000' }],
    };
    v.conflict = true;
    v.canSave = false;
    v.canSubmit = false;
    v.canStartFresh = true;
    const store = storage(v),
      session = await openOperationRequestSession(
        requestIdentity('request_approve'),
        store.channel,
      );
    await expect(
      session.save(requestCompleteValues('request_approve')),
    ).rejects.toThrow('complete current source');
    await session.startFresh();
    expect(session.view.values).toEqual(v.currentValues);
    expect(session.view.source).toEqual(v.currentSource);
    expect(store.channel.exchange.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'startFresh',
      target: v.currentTarget,
      values: v.currentValues,
    });
  });
  it('uses only an explicit original receipt lookup and closes after a lost lookup response', async () => {
    const store = storage({ ...requestSubmittedView(), status: 'review' });
    const session = await openOperationRequestSession(
      requestIdentity(),
      store.channel,
    );
    expect(store.channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
    ]);
    store.channel.exchange.mockImplementationOnce(async () => {
      const before = store.view;
      store.set({
        ...before,
        status: 'done',
        receipt: requestExactReceipt(before),
      });
      throw Error('lookup reply lost');
    });
    await expect(session.checkReceipt()).rejects.toThrow('lookup reply lost');
    await expect(session.checkReceipt()).rejects.toThrow('reopened');
    const opened = await openOperationRequestSession(
      requestIdentity(),
      store.channel,
    );
    expect(opened.view.status).toBe('done');
    expect(store.channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'checkReceipt',
      'read',
    ]);
  });
  it('rejects stale replies after session close without exposing replaced values', async () => {
    const store = storage(),
      session = await openOperationRequestSession(
        requestIdentity(),
        store.channel,
      ),
      hold = deferred<unknown>();
    store.channel.exchange.mockReturnValueOnce(hold.promise);
    const save = session.save(requestCompleteValues('request_create'));
    await Promise.resolve();
    session.close();
    hold.resolve(
      requestNativeView(
        'request_create',
        requestCompleteValues('request_create'),
      ),
    );
    await expect(save).rejects.toThrow();
    expect(() => session.view).toThrow();
  });
});
describe('request discovery and history pagination', () => {
  it('passes only issued cursors and rejects repeated identity pages', async () => {
    const exchange = vi
      .fn<(request: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValue({
        supported: true,
        saved: {
          items: [{ ...requestIdentity(), title: 'Original' }],
          nextCursor: '4',
        },
      });
    const reader = openOperationRequestSaved({ exchange });
    await reader.read();
    await expect(reader.read('8')).rejects.toThrow();
    await expect(reader.read('4')).rejects.toThrow();
    expect(exchange.mock.calls.map(([r]) => r.cursor)).toEqual([
      undefined,
      '4',
    ]);
  });
  it('reads archived raw independently when no live source exists and rejects false done history', async () => {
    const v = requestNativeView('request_create', {
      source_location_id: '',
      destination_location_id: '',
      reason: '  ',
      items: [],
    });
    const exchange = vi
      .fn<(request: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValue({
        supported: true,
        ...requestIdentity(),
        history: {
          items: [
            {
              id: 'a'.repeat(64),
              status: 'draft',
              target: v.target,
              values: v.values,
              submissionId: null,
              receipt: null,
            },
          ],
          nextCursor: null,
        },
      });
    expect(
      (
        await openOperationRequestHistory(requestIdentity(), {
          exchange,
        }).read()
      ).items[0]!.values,
    ).toEqual(v.values);
    expect(exchange.mock.calls[0]![0].action).toBe('history');
  });
});
