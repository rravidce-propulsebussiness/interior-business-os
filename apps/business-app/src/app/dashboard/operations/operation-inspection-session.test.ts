import { describe, expect, it, vi } from 'vitest';
import {
  openOperationInspectionHistory,
  openOperationInspectionSaved,
  openOperationInspectionSession,
} from './operation-inspection-session';
import {
  inspectionSubmissionOrNull,
  type OperationInspectionHistory,
  type OperationInspectionView,
} from './operation-inspection-native';
import {
  operationInspectionEmptyChoices,
  operationInspectionSubmission,
  sameOperationInspectionReview,
} from './operation-inspection-model';
import {
  inspectionIdentity,
  inspectionIds,
  inspectionReadyView,
  inspectionReceipt,
  inspectionUiHash,
  inspectionUiToken,
  inspectionValues,
  inspectionView,
  inspectionWorkspace,
} from './operation-inspection-ui.test-fixtures';
import type {
  OperationInspectionForm,
  OperationInspectionReview,
} from './operation-inspection-types';

vi.mock('../phone-editor', () => ({ openOperationInspectionChannel: vi.fn() }));
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function memory(identity = inspectionIdentity()) {
  const context = inspectionWorkspace(),
    histories: OperationInspectionHistory['items'] = [];
  let values: OperationInspectionForm | null = null,
    review: OperationInspectionReview | null = null,
    status: OperationInspectionView['status'] = 'draft',
    submissionId: string | null = null,
    receipt: OperationInspectionView['receipt'] = null,
    serial = 1,
    lose: string | null = null,
    hold: ReturnType<typeof deferred> | null = null;
  const read = () =>
    inspectionView(identity, context, {
      values,
      review,
      status,
      submissionId,
      receipt,
      token: inspectionUiHash(serial),
    });
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      const extras: Record<string, string[]> = {
        read: [],
        history: request.cursor === undefined ? [] : ['cursor'],
        save: ['token', 'values'],
        review: ['token', 'expectedReview'],
        submit: ['token', 'target', 'submission'],
        start: ['token', 'target', 'request', 'values'],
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
        values = structuredClone(request.values as OperationInspectionForm);
        serial++;
      } else if (request.action === 'review') {
        expect(request.expectedReview).toEqual(before.currentReview);
        histories.push({
          id: inspectionUiHash(serial + 100),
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
        receipt = inspectionReceipt(identity, values!, review!, submissionId!);
        status = 'done';
        return { ...read(), receiptRequested: true };
      } else if (request.action === 'start') {
        expect(before.canStartCurrent).toBe(true);
        const next = operationInspectionSubmission(
          identity,
          before.currentValues!,
          before.currentReview,
        );
        expect(request.target).toEqual(next.command.target);
        expect(request.values).toEqual(before.currentValues);
        expect(request.request).toMatch(/^[a-f0-9-]{36}$/);
        histories.push({
          id: inspectionUiHash(serial + 100),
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

describe('retained inspection session', () => {
  it('sends the exact current seed target to native start and recovers a lost reply without a second restart', async () => {
    const store = memory(inspectionIdentity('inspection_save')),
      session = await openOperationInspectionSession(store.identity, store);
    await session.save(inspectionValues(store.identity, store.context));
    await session.review();
    await session.submit();
    store.attempted();
    await session.read();
    await session.checkReceipt();
    const original = session.view,
      entry = store.context.records[0]!;
    entry.record = structuredClone(original.receipt!.result.record);
    entry.save!.target = {
      ...entry.save!.target,
      version: entry.record.version,
      context: inspectionUiToken(700),
    };
    entry.approve!.target = {
      ...entry.approve!.target,
      version: entry.record.version,
      context: inspectionUiToken(701),
    };
    await session.read();
    const current = session.view,
      expected = operationInspectionSubmission(
        store.identity,
        current.currentValues!,
        current.currentReview,
      );
    store.lose('start');
    await expect(session.startCurrent()).rejects.toThrow('lost');
    const request = store.exchange.mock.calls.find(
      ([item]) => item.action === 'start',
    )![0];
    expect(request.target).toEqual(expected.command.target);
    expect(request.target).not.toEqual(original.target);
    const reopened = await openOperationInspectionSession(
      store.identity,
      store,
    );
    expect(reopened.view.values).toEqual(current.currentValues);
    expect(reopened.view.review).toEqual(current.currentReview);
    expect(store.histories.at(-1)!.receipt).toEqual(original.receipt);
    await expect(reopened.startCurrent()).rejects.toThrow();
    expect(
      store.exchange.mock.calls.filter(([item]) => item.action === 'start'),
    ).toHaveLength(1);
  });
  it('serializes A→B→A raw saves and never captures a source during typing', async () => {
    const store = memory(),
      session = await openOperationInspectionSession(store.identity, store),
      values = inspectionValues(store.identity, store.context),
      held = store.hold();
    const a = session.save({ ...values, notes: 'A' }),
      b = session.save({ ...values, notes: 'B' }),
      finalA = session.save({ ...values, notes: 'A' });
    await vi.waitFor(() =>
      expect(
        store.exchange.mock.calls.filter(
          ([request]) => request.action === 'save',
        ),
      ).toHaveLength(1),
    );
    held.resolve();
    await Promise.all([a, b, finalA]);
    expect(session.view.values!.notes).toBe('A');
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
      session = await openOperationInspectionSession(store.identity, store),
      values = inspectionValues(store.identity, store.context, false);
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
      session = await openOperationInspectionSession(store.identity, store),
      values = inspectionValues();
    store.lose('save');
    await expect(session.save(values)).rejects.toThrow('lost');
    expect(() =>
      session.save({ ...values, notes: 'must not retry' }),
    ).toThrow();
    const reopened = await openOperationInspectionSession(
      store.identity,
      store,
    );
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
      session = await openOperationInspectionSession(store.identity, store),
      values = inspectionValues();
    await session.save(values);
    store.lose('review');
    await expect(session.review()).rejects.toThrow('lost');
    await expect(session.submit()).rejects.toThrow();
    const reopened = await openOperationInspectionSession(
      store.identity,
      store,
    );
    expect(reopened.view.values).toEqual(values);
    expect(
      sameOperationInspectionReview(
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
    const store = memory(inspectionIdentity('inspection_approve')),
      session = await openOperationInspectionSession(store.identity, store),
      values = inspectionValues(store.identity);
    await session.save(values);
    await session.review();
    store.lose('submit');
    await expect(session.submit()).rejects.toThrow('lost');
    store.attempted();
    const reopened = await openOperationInspectionSession(
      store.identity,
      store,
    );
    await expect(reopened.submit()).rejects.toThrow();
    await reopened.checkReceipt();
    expect(reopened.view.status).toBe('done');
    expect(reopened.view.receipt!.result.status).toBe('passed');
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
    const identity = inspectionIdentity(),
      context = inspectionWorkspace(),
      ready = inspectionReadyView(identity, context),
      channel = {
        exchange: vi.fn(async (request: Record<string, unknown>) =>
          request.action === 'read'
            ? ready
            : inspectionView(identity, context, {
                values: request.values as OperationInspectionForm,
                review: null,
              }),
        ),
      };
    const session = await openOperationInspectionSession(identity, channel);
    await expect(
      session.save({ ...ready.values!, notes: 'new raw notes' }),
    ).rejects.toThrow('not confirmed');
    expect(() => session.view).toThrow();
  });
  it('saves exact raw values under an incomplete read-only authoring context while preserving the captured review', async () => {
    const identity = inspectionIdentity('inspection_save'),
      full = inspectionWorkspace(),
      ready = inspectionReadyView(identity, full),
      context = {
        ...full,
        access: {
          schemaVersion: 1 as const,
          complete: false,
          view: true,
          submit: false,
        },
        creation: null,
        records: [],
        choices: operationInspectionEmptyChoices(),
        reason: 'Current authoring source is incomplete.',
      };
    let values = ready.values!;
    const exchange = vi.fn(async (request: Record<string, unknown>) => {
        if (request.action === 'save')
          values = structuredClone(request.values as OperationInspectionForm);
        return inspectionView(identity, context, {
          values,
          review: ready.review,
        });
      }),
      session = await openOperationInspectionSession(identity, { exchange });
    await session.save({
      ...values,
      notes: '  Still saved exactly\nwhile authoring is unavailable  ',
    });
    expect(session.view.values!.notes).toContain(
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
    const identity = inspectionIdentity('inspection_approve'),
      context = inspectionWorkspace(),
      ready = inspectionReadyView(identity, context),
      receipt = inspectionReceipt(identity, ready.values!, ready.review!),
      done = inspectionView(identity, context, {
        values: ready.values,
        review: ready.review,
        status: 'done',
        submissionId: inspectionIds.submission,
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
    const pending = openOperationInspectionSession(identity, channel);
    await vi.waitFor(() =>
      expect(channel.confirmCurrent).toHaveBeenCalledTimes(1),
    );
    revoked = true;
    held.resolve();
    await expect(pending).rejects.toThrow('changed generation');
  });
  it('rejects repeated history pages and saved identities rather than reopening another original', async () => {
    const identity = inspectionIdentity(),
      values = inspectionValues(),
      item = {
        id: inspectionUiHash(91),
        status: 'draft',
        values,
        review: null,
        source: null,
        target: null,
        submissionId: null,
        receipt: null,
      },
      reader = openOperationInspectionHistory(identity, {
        exchange: vi.fn(async () => ({
          ...identity,
          supported: true,
          history: { items: [item], nextCursor: '1' },
        })),
      });
    await reader.read();
    await expect(reader.read('1')).rejects.toThrow();
    const saved = openOperationInspectionSaved({
      exchange: vi.fn(async () => ({
        supported: true,
        saved: {
          items: [
            { ...identity, title: 'one' },
            { ...identity, title: 'two' },
          ],
          nextCursor: null,
        },
      })),
    });
    await expect(saved.read()).rejects.toThrow();
    expect(inspectionSubmissionOrNull(identity, values, null)).toBeNull();
  });
});
