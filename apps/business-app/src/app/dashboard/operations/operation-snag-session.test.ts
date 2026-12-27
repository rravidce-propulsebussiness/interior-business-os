import { describe, expect, it, vi } from 'vitest';
vi.mock('../phone-editor', () => ({ openOperationSnagChannel: vi.fn() }));
import {
  openOperationSnagHistory,
  openOperationSnagSaved,
  openOperationSnagSession,
} from './operation-snag-session';
import { sameOperationSnagReview } from './operation-snag-model';
import {
  OPERATION_SNAG_ACTIONS,
  type OperationSnagForm,
  type OperationSnagReview,
} from './operation-snag-types';
import {
  type OperationSnagHistory,
  type OperationSnagView,
} from './operation-snag-native';
import {
  snagContext,
  snagIdentity,
  snagIds,
  snagReceipt,
  snagUiHash,
  snagValues,
  snagView,
  snagWorkspace,
} from './operation-snag-ui.test-fixtures';
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
function memory(identity = snagIdentity()) {
  const context = snagWorkspace(),
    histories: OperationSnagHistory['items'] = [];
  let values: OperationSnagForm | null = null,
    review: OperationSnagReview | null = null,
    status: OperationSnagView['status'] = 'draft',
    submissionId: string | null = null,
    receipt: OperationSnagView['receipt'] = null,
    serial = 1,
    lose: string | null = null,
    hold: ReturnType<typeof deferred> | null = null;
  const read = () =>
    snagView(identity, context, {
      values,
      review,
      status,
      submissionId,
      receipt,
      token: snagUiHash(serial),
    });
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      const extra: Record<string, string[]> = {
        read: [],
        history: request.cursor === undefined ? [] : ['cursor'],
        save: ['token', 'values'],
        review: ['token', 'expectedReview'],
        submit: ['token', 'target', 'submission'],
        start: ['token', 'request', 'values', 'expectedReview'],
        checkReceipt: ['token'],
      };
      expect(Object.keys(request).sort()).toEqual(
        [
          'action',
          'operation',
          'projectId',
          'mode',
          'recordId',
          ...(extra[String(request.action)] ?? []),
        ].sort(),
      );
      expect(request).toMatchObject(identity);
      if (request.action === 'read') return read();
      if (request.action === 'history')
        return {
          ...identity,
          supported: true,
          history: { items: histories.slice(0, 4), nextCursor: null },
        };
      const before = read();
      expect(request.token).toBe(before.token);
      if (request.action === 'save') {
        values = structuredClone(request.values as OperationSnagForm);
        serial++;
      } else if (request.action === 'review') {
        expect(request.expectedReview).toEqual(before.currentReview);
        histories.push({
          id: snagUiHash(serial + 100),
          status: 'draft',
          target: before.target,
          source: before.source,
          review,
          values: structuredClone(values!),
          submissionId: null,
          receipt: null,
        });
        review = structuredClone(before.currentReview);
        serial++;
      } else if (request.action === 'submit') {
        expect(before.canSubmit).toBe(true);
        expect(request.target).toEqual(before.target);
        status = 'pending';
        submissionId = request.submission as string;
        serial++;
      } else if (request.action === 'checkReceipt') {
        expect(status).toBe('review');
        receipt = snagReceipt(identity, values!, review!, submissionId!);
        status = 'done';
        return { ...read(), receiptRequested: true };
      } else if (request.action === 'start') {
        expect(before.canStartCurrent).toBe(true);
        expect(request.values).toEqual(before.currentValues);
        expect(request.expectedReview).toEqual(before.currentReview);
        expect(request).not.toHaveProperty('target');
        expect(request.request).toMatch(/^[a-f0-9-]{36}$/);
        histories.push({
          id: snagUiHash(serial + 100),
          status: 'done',
          target: before.target,
          source: before.source,
          review: before.review,
          values: before.values!,
          submissionId,
          receipt,
        });
        values = structuredClone(before.currentValues);
        review = structuredClone(before.currentReview);
        status = 'draft';
        submissionId = null;
        receipt = null;
        serial++;
      } else throw Error('Unexpected fixture action');
      if (hold) {
        const pending = hold;
        hold = null;
        await pending.promise;
      }
      if (lose === request.action) {
        lose = null;
        throw Error('Original reply was lost');
      }
      return read();
    },
  );
  return {
    context,
    identity,
    histories,
    exchange,
    read,
    lose(action: string) {
      lose = action;
    },
    hold() {
      const next = deferred();
      hold = next;
      return next;
    },
    attempted() {
      status = 'review';
    },
  };
}
describe('retained snag sessions and exact outbound commands', () => {
  it.each(OPERATION_SNAG_ACTIONS)(
    'saves reviews submits and checks the original %s receipt without replay',
    async (operation) => {
      const store = memory(snagIdentity(operation)),
        session = await openOperationSnagSession(store.identity, store),
        values = snagValues(store.identity, store.context);
      await session.save(values);
      await session.review();
      await session.submit();
      store.attempted();
      await session.read();
      await session.checkReceipt();
      expect(session.view.status).toBe('done');
      expect(session.view.values).toEqual(values);
      expect(session.view.receipt?.operation).toBe(operation);
      expect(
        store.exchange.mock.calls.map(([request]) => request.action),
      ).toEqual(['read', 'save', 'review', 'submit', 'read', 'checkReceipt']);
      await expect(session.submit()).rejects.toThrow();
    },
  );
  it('starts exact current raw assignment with a partial review and recovers a lost start reply once', async () => {
    const store = memory(snagIdentity('snag_assign')),
      session = await openOperationSnagSession(store.identity, store);
    await session.save(snagValues(store.identity, store.context));
    await session.review();
    await session.submit();
    store.attempted();
    await session.read();
    await session.checkReceipt();
    const original = session.view;
    const next = snagContext({
      ...original.receipt!.result.record,
      assigned_to: snagIds.peer,
    });
    const authority = next.records[0]!.actions.find(
      (action) => action.operation === 'snag_assign',
    );
    if (authority?.operation !== 'snag_assign') throw Error();
    authority.keptReferences.member = null;
    next.choices.members = [];
    store.context.records[0] = next.records[0]!;
    store.context.choices.members = [];
    await session.read();
    const displayed = session.view;
    expect(displayed.canStartCurrent).toBe(true);
    expect(displayed.currentTarget).toBeNull();
    store.lose('start');
    await expect(session.startCurrent()).rejects.toThrow('lost');
    const request = store.exchange.mock.calls.find(
      ([value]) => value.action === 'start',
    )![0];
    expect(request.expectedReview).toEqual(displayed.currentReview);
    expect(request.values).toEqual(displayed.currentValues);
    expect(request).not.toHaveProperty('target');
    const reopened = await openOperationSnagSession(store.identity, store);
    expect(reopened.view.values).toEqual(displayed.currentValues);
    expect(reopened.view.review).toEqual(displayed.currentReview);
    expect(store.histories.at(-1)!.receipt).toEqual(original.receipt);
    await expect(reopened.startCurrent()).rejects.toThrow();
    expect(
      store.exchange.mock.calls.filter(([value]) => value.action === 'start'),
    ).toHaveLength(1);
  });
  it('starts a closed cancelled record using an independently read seed even when current review is null', async () => {
    const identity = snagIdentity('snag_assign'),
      context = snagWorkspace();
    context.records[0]!.actions = [];
    const closed = snagView(identity, context, {
      canSave: false,
      canReview: false,
      canSubmit: false,
      canStartCurrent: true,
    });
    const exchange = vi.fn(async (request: Record<string, unknown>) =>
      request.action === 'read'
        ? closed
        : snagView(identity, context, {
            values: request.values as OperationSnagForm,
            review: null,
          }),
    );
    const session = await openOperationSnagSession(identity, { exchange });
    await session.startCurrent();
    expect(exchange.mock.calls[1]![0]).toMatchObject({
      action: 'start',
      values: closed.currentValues,
      expectedReview: null,
    });
    expect(exchange.mock.calls[1]![0]).not.toHaveProperty('target');
    expect(session.view.canSave).toBe(true);
    expect(session.view.canSubmit).toBe(false);
  });
  it('serializes A to B to A raw edits without capturing source proof', async () => {
    const store = memory(),
      session = await openOperationSnagSession(store.identity, store),
      values = snagValues(),
      held = store.hold();
    if (!('title' in values)) throw Error();
    const a = session.save({ ...values, title: 'A' }),
      b = session.save({ ...values, title: 'B' }),
      final = session.save({ ...values, title: 'A' });
    await vi.waitFor(() =>
      expect(
        store.exchange.mock.calls.filter(([r]) => r.action === 'save'),
      ).toHaveLength(1),
    );
    held.resolve();
    await Promise.all([a, b, final]);
    expect(session.view.values).toMatchObject({ title: 'A' });
    expect(session.view.review).toBeNull();
  });
  it.each(['save', 'review', 'submit'])(
    'holds a lost %s reply until the exact retained state is reopened',
    async (action) => {
      const store = memory(),
        session = await openOperationSnagSession(store.identity, store),
        values = snagValues();
      if (action !== 'save') await session.save(values);
      if (action === 'submit') await session.review();
      store.lose(action);
      await expect(
        action === 'save'
          ? session.save(values)
          : action === 'review'
            ? session.review()
            : session.submit(),
      ).rejects.toThrow('lost');
      expect(() => session.view).toThrow();
      const reopened = await openOperationSnagSession(store.identity, store);
      expect(reopened.view.values).toEqual(values);
      expect(
        store.exchange.mock.calls.filter(([r]) => r.action === action),
      ).toHaveLength(1);
      if (action === 'review')
        expect(
          sameOperationSnagReview(
            reopened.view.review,
            reopened.view.currentReview,
          ),
        ).toBe(true);
      if (action === 'submit') expect(reopened.view.status).toBe('pending');
    },
  );
  it('archives partial review and raw fields without silently queueing', async () => {
    const store = memory(),
      session = await openOperationSnagSession(store.identity, store),
      values = snagValues(store.identity, store.context, false);
    await session.save(values);
    await session.review();
    expect(session.view.target).toBeNull();
    expect(store.histories[0]!.values).toEqual(values);
    expect((await session.history()).items).toEqual(store.histories);
    await expect(session.submit()).rejects.toThrow();
  });
  it('rechecks channel generation after asynchronous receipt decoding before exposing a reply', async () => {
    const store = memory(),
      confirmCurrent = vi.fn(async () => {
        throw Error('Native generation changed');
      });
    await expect(
      openOperationSnagSession(store.identity, {
        exchange: store.exchange,
        confirmCurrent,
      }),
    ).rejects.toThrow('generation');
    expect(confirmCurrent).toHaveBeenCalledOnce();
  });
  it('rejects duplicate saved and history cursors rather than silently skipping originals', async () => {
    const identity = snagIdentity(),
      saved = openOperationSnagSaved({
        exchange: vi.fn(async () => ({
          supported: true,
          saved: {
            items: [{ ...identity, title: 'Saved snag' }],
            nextCursor: '1',
          },
        })),
      });
    await saved.read();
    await expect(saved.read('1')).rejects.toThrow();
    const history = openOperationSnagHistory(identity, {
      exchange: vi.fn(async () => ({
        ...identity,
        supported: true,
        history: { items: [], nextCursor: '1' },
      })),
    });
    await history.read();
    await expect(history.read('1')).rejects.toThrow();
  });
});
