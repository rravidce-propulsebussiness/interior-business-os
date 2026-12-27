import { describe, expect, it, vi } from 'vitest';
import { openOperationWorkOrderSession } from './operation-work-order-session';
import { operationWorkOrderCommand } from './operation-work-order-model';
import {
  woCommand,
  woReceipt,
  woSubmission,
  woValues,
  woView,
} from './operation-work-order.test-fixtures';
import type { OperationWorkOrderForm } from './operation-work-order-types';
import type { OperationWorkOrderView } from './operation-work-order-native';
function storage() {
  let view = woView();
  const exchange = vi.fn<
    (request: Record<string, unknown>) => Promise<unknown>
  >(async (request) => {
    if (request.action === 'save') {
      const values = structuredClone(request.values) as OperationWorkOrderForm;
      view = {
        ...view,
        token: 'b'.repeat(64),
        values,
        canSubmit: !!operationWorkOrderCommand(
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
    return structuredClone(view);
  });
  return {
    channel: { exchange },
    get view() {
      return structuredClone(view);
    },
    set(next: OperationWorkOrderView) {
      view = structuredClone(next);
    },
  };
}
const identity = (v = woView()) => ({
  operation: v.operation,
  projectId: v.projectId,
  recordId: v.recordId,
});
describe('work order retained sessions', () => {
  it('serializes and snapshots rapid A to B to A saves before async waits', async () => {
    const store = storage(),
      session = await openOperationWorkOrderSession(identity(), store.channel),
      a = woValues('work_order_create');
    await session.save(a);
    let release!: () => void;
    const wait = new Promise<void>((r) => {
      release = r;
    });
    const original = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      await wait;
      return original(request);
    });
    const b = { ...a, scope: ' B ' },
      first = session.save(b),
      second = session.save(a);
    b.scope = 'caller overwrite';
    release();
    await Promise.all([first, second]);
    expect(store.view.values).toEqual(a);
    expect(
      store.channel.exchange.mock.calls
        .filter(([r]) => r.action === 'save')
        .map(([r]) => (r.values as OperationWorkOrderForm).scope),
    ).toEqual([a.scope, ' B ', a.scope]);
  });
  it('holds a lost queue response and cannot invent a second submission', async () => {
    const store = storage(),
      session = await openOperationWorkOrderSession(identity(), store.channel);
    await session.save(woValues('work_order_create'));
    const original = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      await original(request);
      throw Error('reply lost');
    });
    await expect(session.submit()).rejects.toThrow('reply lost');
    await expect(session.submit()).rejects.toThrow();
    const keys = store.channel.exchange.mock.calls
      .filter(([r]) => r.action === 'submit')
      .map(([r]) => r.submission);
    expect(keys).toHaveLength(1);
    expect(store.view.submissionId).toBe(keys[0]);
    const reopened = await openOperationWorkOrderSession(
      identity(),
      store.channel,
    );
    expect(reopened.view.status).toBe('pending');
    await expect(reopened.submit()).rejects.toThrow();
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('rejects stale authority even if a save response claims writable flags', async () => {
    const store = storage(),
      session = await openOperationWorkOrderSession(identity(), store.channel),
      original = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      const reply = (await original(request)) as OperationWorkOrderView;
      reply.currentSource!.target.context =
        reply.currentSource!.target.context.replace(/a/g, 'b');
      reply.currentTarget = structuredClone(reply.currentSource!.target);
      return reply;
    });
    await expect(session.save(woValues('work_order_create'))).rejects.toThrow();
    expect(() => session.view).toThrow();
  });
  it('checks only the original receipt after an uncertain attempt and pins its raw values', async () => {
    const store = storage(),
      v = woView();
    store.set({
      ...v,
      status: 'review',
      values: woValues(v.operation),
      submissionId: woSubmission,
      canSave: false,
      canSubmit: false,
    });
    const session = await openOperationWorkOrderSession(
      identity(v),
      store.channel,
    );
    store.channel.exchange.mockImplementationOnce(async (request) => {
      expect(request.action).toBe('checkReceipt');
      return {
        ...store.view,
        status: 'done',
        receipt: woReceipt(woCommand()),
        receiptRequested: true,
      };
    });
    await session.checkReceipt();
    expect(session.view.status).toBe('done');
    expect(
      store.channel.exchange.mock.calls.some(([r]) => r.action === 'submit'),
    ).toBe(false);
  });
  it('keeps malformed UTF16 raw saves intact and holds their submit button', async () => {
    const store = storage(),
      session = await openOperationWorkOrderSession(identity(), store.channel);
    const values = {
      ...woValues('work_order_create'),
      scope: 'unfinished\ud800\u0000',
    };
    await session.save(values);
    expect(session.view.values).toEqual(values);
    expect(session.view.canSubmit).toBe(false);
    await expect(session.submit()).rejects.toThrow();
  });
});
