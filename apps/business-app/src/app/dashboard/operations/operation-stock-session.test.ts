import { describe, expect, it, vi } from 'vitest';
import {
  openOperationStockHistory,
  openOperationStockSaved,
  openOperationStockSession,
} from './operation-stock-session';
import {
  stockSubmissionOrNull,
  type OperationStockHistory,
  type OperationStockView,
} from './operation-stock-native';
import {
  operationStockEmptyChoices,
  sameOperationStockReview,
} from './operation-stock-model';
import {
  stockIdentity,
  stockIds,
  stockReadyView,
  stockReceipt,
  stockUiHash,
  stockValues,
  stockView,
  stockWorkspace,
} from './operation-stock-ui.test-fixtures';
import type {
  OperationStockForm,
  OperationStockReview,
} from './operation-stock-types';

vi.mock('../phone-editor', () => ({ openOperationStockChannel: vi.fn() }));
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function memory(identity = stockIdentity()) {
  const context = stockWorkspace(),
    histories: OperationStockHistory['items'] = [];
  let values: OperationStockForm | null = null,
    review: OperationStockReview | null = null,
    status: OperationStockView['status'] = 'draft',
    submissionId: string | null = null,
    receipt: OperationStockView['receipt'] = null,
    serial = 1,
    lose: string | null = null,
    hold: ReturnType<typeof deferred> | null = null;
  const read = () =>
    stockView(identity, context, {
      values,
      review,
      status,
      submissionId,
      receipt,
      token: stockUiHash(serial),
    });
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      const extras: Record<string, string[]> = {
        read: [],
        history: request.cursor === undefined ? [] : ['cursor'],
        save: ['token', 'values'],
        review: ['token', 'expectedReview'],
        submit: ['token', 'target', 'submission'],
        checkReceipt: ['token'],
      };
      expect(Object.keys(request).sort()).toEqual(
        [
          'action',
          'operation',
          'projectId',
          'mode',
          'recordId',
          ...(extras[String(request.action)] ?? []),
        ].sort(),
      );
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
        expect(request).not.toHaveProperty('target');
        values = structuredClone(request.values as OperationStockForm);
        serial++;
      } else if (request.action === 'review') {
        expect(request.expectedReview).toEqual(before.currentReview);
        histories.push({
          id: stockUiHash(serial + 100),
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
        receipt = stockReceipt(identity, values!, review!, submissionId!);
        status = 'done';
        return { ...read(), receiptRequested: true };
      } else
        throw Error('Unexpected fixture action: ' + String(request.action));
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

describe('retained stock session', () => {
  it('keeps a cancelled preparation closed and exposes only its original history until a new UUID is chosen', async () => {
    const identity = stockIdentity(),
      context = stockWorkspace(),
      ready = stockReadyView(identity, context),
      closed = stockView(identity, context, {
        canSave: false,
        canReview: false,
        canSubmit: false,
        message:
          'This preparation was cancelled. Start another independent preparation.',
      }),
      item = {
        id: stockUiHash(900),
        status: 'cancelled' as const,
        target: ready.target,
        source: ready.source,
        review: ready.review,
        values: ready.values!,
        submissionId: stockIds.submission,
        receipt: null,
      },
      exchange = vi.fn(async (request: Record<string, unknown>) =>
        request.action === 'history'
          ? {
              ...identity,
              supported: true,
              history: { items: [item], nextCursor: null },
            }
          : closed,
      ),
      session = await openOperationStockSession(identity, { exchange });
    await expect(session.save(ready.values!)).rejects.toThrow();
    await expect(session.review()).rejects.toThrow();
    await expect(session.submit()).rejects.toThrow();
    expect((await session.history()).items).toEqual([item]);
    expect(exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'history',
    ]);
    expect('startCurrent' in session).toBe(false);
  });
  it('serializes A→B→A raw saves and never captures a source during typing', async () => {
    const store = memory(),
      session = await openOperationStockSession(store.identity, store),
      values = stockValues(store.identity, store.context),
      held = store.hold();
    const a = session.save({ ...values, reason: 'A' }),
      b = session.save({ ...values, reason: 'B' }),
      finalA = session.save({ ...values, reason: 'A' });
    await vi.waitFor(() =>
      expect(
        store.exchange.mock.calls.filter(
          ([request]) => request.action === 'save',
        ),
      ).toHaveLength(1),
    );
    held.resolve();
    await Promise.all([a, b, finalA]);
    expect(session.view.values!.reason).toBe('A');
    expect(session.view.review).toBeNull();
    expect(session.view.canSubmit).toBe(false);
    expect(
      store.exchange.mock.calls.some(
        ([request]) =>
          request.action === 'review' || request.action === 'submit',
      ),
    ).toBe(false);
  });
  it('persists incomplete selections, captures partial review explicitly and archives the prior original without changing raw input', async () => {
    const store = memory(),
      session = await openOperationStockSession(store.identity, store),
      values = stockValues(store.identity, store.context, false);
    await session.save(values);
    await session.review();
    expect(session.view.review).not.toBeNull();
    expect(session.view.target).toBeNull();
    expect(session.view.values).toEqual(values);
    expect(store.histories).toHaveLength(1);
    expect(store.histories[0]!.review).toBeNull();
    expect(store.histories[0]!.values).toEqual(values);
    await expect(session.review()).rejects.toThrow();
    expect(
      store.exchange.mock.calls.filter(
        ([request]) => request.action === 'review',
      ),
    ).toHaveLength(1);
  });
  it('holds a lost save reply until the exact retained copy is reopened', async () => {
    const store = memory(),
      session = await openOperationStockSession(store.identity, store),
      values = stockValues();
    store.lose('save');
    await expect(session.save(values)).rejects.toThrow('lost');
    expect(() =>
      session.save({ ...values, reason: 'must not retry' }),
    ).toThrow();
    const reopened = await openOperationStockSession(store.identity, store);
    expect(reopened.view.values).toEqual(values);
    expect(reopened.view.review).toBeNull();
    expect(
      store.exchange.mock.calls.filter(
        ([request]) => request.action === 'save',
      ),
    ).toHaveLength(1);
  });
  it('recovers a lost review acknowledgement without duplicating history or silently queueing', async () => {
    const store = memory(),
      session = await openOperationStockSession(store.identity, store),
      values = stockValues();
    await session.save(values);
    store.lose('review');
    await expect(session.review()).rejects.toThrow('lost');
    await expect(session.submit()).rejects.toThrow();
    const reopened = await openOperationStockSession(store.identity, store);
    expect(reopened.view.values).toEqual(values);
    expect(
      sameOperationStockReview(
        reopened.view.review,
        reopened.view.currentReview,
      ),
    ).toBe(true);
    expect(store.histories).toHaveLength(1);
    expect((await reopened.history()).items).toEqual(store.histories);
    expect(
      store.exchange.mock.calls.some(
        ([request]) => request.action === 'submit',
      ),
    ).toBe(false);
  });
  it('does not replay a lost submission and resolves its exact receipt through explicit read-only lookup', async () => {
    const store = memory(stockIdentity('stock_issue_to_site')),
      session = await openOperationStockSession(store.identity, store),
      values = stockValues(store.identity);
    await session.save(values);
    await session.review();
    store.lose('submit');
    await expect(session.submit()).rejects.toThrow('lost');
    store.attempted();
    const reopened = await openOperationStockSession(store.identity, store);
    await expect(reopened.submit()).rejects.toThrow();
    await reopened.checkReceipt();
    expect(reopened.view.status).toBe('done');
    expect(reopened.view.receipt!.result.kind).toBe('issue_to_site');
    expect(
      store.exchange.mock.calls.filter(
        ([request]) => request.action === 'submit',
      ),
    ).toHaveLength(1);
    expect(
      store.exchange.mock.calls.filter(
        ([request]) => request.action === 'checkReceipt',
      ),
    ).toHaveLength(1);
  });
  it('rejects a save acknowledgement that silently changes the earlier review', async () => {
    const identity = stockIdentity(),
      context = stockWorkspace(),
      ready = stockReadyView(identity, context),
      channel = {
        exchange: vi.fn(async (request: Record<string, unknown>) =>
          request.action === 'read'
            ? ready
            : stockView(identity, context, {
                values: request.values as OperationStockForm,
                review: null,
              }),
        ),
      };
    const session = await openOperationStockSession(identity, channel);
    await expect(
      session.save({ ...ready.values!, reason: 'new raw reason' }),
    ).rejects.toThrow('not confirmed');
    expect(() => session.view).toThrow();
  });
  it('saves exact raw values under an incomplete read-only authoring context while preserving the captured review', async () => {
    const identity = stockIdentity('stock_adjustment'),
      full = stockWorkspace(),
      ready = stockReadyView(identity, full),
      context = {
        ...full,
        access: {
          schemaVersion: 1 as const,
          complete: false,
          view: true,
          submit: false,
        },
        authorityContext: null,
        bases: [],
        choices: operationStockEmptyChoices(),
        reason: 'Current authoring source is incomplete.',
      };
    let values = ready.values!;
    const exchange = vi.fn(async (request: Record<string, unknown>) => {
        if (request.action === 'save')
          values = structuredClone(request.values as OperationStockForm);
        return stockView(identity, context, {
          values,
          review: ready.review,
        });
      }),
      session = await openOperationStockSession(identity, { exchange });
    await session.save({
      ...values,
      reason: '  Still saved exactly\nwhile authoring is unavailable  ',
    });
    expect(session.view.values!.reason).toContain(
      'while authoring is unavailable',
    );
    expect(session.view.review).toEqual(ready.review);
    expect(session.view.canSave).toBe(true);
    await expect(session.review()).rejects.toThrow();
    await expect(session.submit()).rejects.toThrow();
    expect(exchange.mock.calls.map(([request]) => request.action)).toEqual([
      'read',
      'save',
    ]);
  });
  it('awaits the post-witness native generation check before exposing an acknowledged approval', async () => {
    const identity = stockIdentity('stock_issue_to_site'),
      context = stockWorkspace(),
      ready = stockReadyView(identity, context),
      receipt = stockReceipt(identity, ready.values!, ready.review!),
      done = stockView(identity, context, {
        values: ready.values,
        review: ready.review,
        status: 'done',
        submissionId: stockIds.submission,
        receipt,
      }),
      held = deferred();
    let revoked = false;
    const channel = {
      exchange: vi.fn(async () => done),
      assertCurrent: () => {
        if (revoked) throw Error('changed generation');
      },
      confirmCurrent: vi.fn(() => held.promise),
    };
    const pending = openOperationStockSession(identity, channel);
    await vi.waitFor(() =>
      expect(channel.confirmCurrent).toHaveBeenCalledTimes(1),
    );
    revoked = true;
    held.resolve();
    await expect(pending).rejects.toThrow('changed generation');
  });
  it('rejects repeated history pages and saved identities rather than reopening another original', async () => {
    const identity = stockIdentity(),
      values = stockValues(),
      item = {
        id: stockUiHash(91),
        status: 'draft',
        values,
        review: null,
        source: null,
        target: null,
        submissionId: null,
        receipt: null,
      },
      reader = openOperationStockHistory(identity, {
        exchange: vi.fn(async () => ({
          ...identity,
          supported: true,
          history: { items: [item], nextCursor: '1' },
        })),
      });
    await reader.read();
    await expect(reader.read('1')).rejects.toThrow();
    const saved = openOperationStockSaved({
      exchange: vi.fn(async () => ({
        supported: true,
        saved: {
          items: [
            { ...identity, title: 'one', usage: null },
            { ...identity, title: 'two', usage: null },
          ],
          nextCursor: null,
        },
      })),
    });
    await expect(saved.read()).rejects.toThrow();
    expect(stockSubmissionOrNull(identity, values, null)).toBeNull();
  });
});
