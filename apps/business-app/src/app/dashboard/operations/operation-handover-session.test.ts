import { describe, expect, it, vi } from 'vitest';
import {
  openOperationHandoverHistory,
  openOperationHandoverSaved,
  openOperationHandoverSession,
} from './operation-handover-session';
import {
  operationHandoverCommand,
  type OperationHandoverRawForm,
} from './operation-handover-model';
import {
  newOperationHandoverForm,
  operationHandoverFormSchema,
} from './operation-handover-schema';
import type { OperationHandoverView } from './operation-handover-native';
import {
  handoverCompleteValues,
  handoverIdentity,
  handoverNativeView,
  handoverOtherPlan,
  handoverReceipt,
  handoverSubmission,
} from './operation-handover-ui.test-fixtures';
function storage(initial = handoverNativeView()) {
  let view = structuredClone(initial);
  const exchange = vi.fn<
    (request: Record<string, unknown>) => Promise<unknown>
  >(async (request) => {
    if (request.action === 'save') {
      const values = structuredClone(
        request.values,
      ) as OperationHandoverRawForm;
      view = {
        ...view,
        token: 'b'.repeat(64),
        values,
        canSubmit: !!operationHandoverCommand(
          view.operation,
          view.projectId,
          view.target,
          values,
          view.source,
          view.templates,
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
        templates: structuredClone(view.currentTemplates),
        target: structuredClone(view.currentTarget!),
        values: structuredClone(request.values) as OperationHandoverRawForm,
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
    set(next: OperationHandoverView) {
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
describe('retained handover sessions', () => {
  it('clones raw text and invalid dates before serialized saves and preserves A to B to A', async () => {
    const store = storage(handoverNativeView('handover_save', null)),
      session = await openOperationHandoverSession(
        handoverIdentity(),
        store.channel,
      );
    const a = operationHandoverFormSchema.parse(
      handoverCompleteValues('handover_save'),
    );
    a.handover_date = '2026-02-';
    await session.save(a);
    const hold = deferred<unknown>(),
      head = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      await hold.promise;
      return head(request);
    });
    const b = { ...a, customer_notes: ' B  ' };
    const first = session.save(b),
      second = session.save(a);
    b.customer_notes = 'caller overwrite';
    hold.resolve(undefined);
    await Promise.all([first, second]);
    expect(store.view.values).toEqual(a);
    expect(
      store.channel.exchange.mock.calls
        .filter(([r]) => r.action === 'save')
        .map(([r]) => (r.values as typeof a).customer_notes),
    ).toEqual([a.customer_notes, ' B  ', a.customer_notes]);
    expect(store.view.canSubmit).toBe(false);
  });
  it('keeps another plan preparation independent while an earlier plan create is pending', async () => {
    const aStore = storage(handoverNativeView('handover_create')),
      bStore = storage(
        handoverNativeView('handover_create', null, handoverOtherPlan),
      );
    const first = await openOperationHandoverSession(
      handoverIdentity('handover_create'),
      aStore.channel,
    );
    await first.submit();
    const second = await openOperationHandoverSession(
      handoverIdentity('handover_create', handoverOtherPlan),
      bStore.channel,
    );
    const raw = { plan_id: ' unfinished plan ', template_id: 'partial' };
    await second.save(raw);
    expect(first.view.status).toBe('pending');
    expect(second.view.values).toEqual(raw);
    expect(first.view.recordId).not.toBe(second.view.recordId);
    await expect(first.startCurrent()).rejects.toThrow();
  });
  it('holds a lost approval response and recovers both exact handover and plan results without resubmission', async () => {
    const store = storage(handoverNativeView('handover_approve')),
      session = await openOperationHandoverSession(
        handoverIdentity('handover_approve'),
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
      receipt: handoverReceipt(store.view, store.view.submissionId!),
    });
    const reopened = await openOperationHandoverSession(
      handoverIdentity('handover_approve'),
      store.channel,
    );
    expect(reopened.view.receipt?.result).toMatchObject({
      status: 'approved',
      planStatus: 'handed_over',
      planVersion: 8,
    });
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('quarantines a wrong raw save acknowledgment and refuses queued followups', async () => {
    const store = storage(handoverNativeView('handover_save', null)),
      session = await openOperationHandoverSession(
        handoverIdentity(),
        store.channel,
      );
    const raw = operationHandoverFormSchema.parse(
      handoverCompleteValues('handover_save'),
    );
    store.channel.exchange.mockResolvedValueOnce({
      ...handoverNativeView(),
      values: { ...raw, internal_notes: 'different' },
    });
    const save = session.save(raw),
      next = session.save({ ...raw, internal_notes: 'later' });
    await expect(save).rejects.toThrow('not confirmed');
    await expect(next).rejects.toThrow('reopened');
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'save'),
    ).toHaveLength(1);
  });
  it('requires explicit fresh preparation after a source revision and retains the old raw until then', async () => {
    const view = handoverNativeView();
    view.currentSource!.target.version++;
    view.currentSource!.target.context = view.target.context.replace(
      /a{32}$/,
      'b'.repeat(32),
    );
    view.currentSource!.values.customer_notes = 'Current canonical note';
    view.currentTarget = structuredClone(view.currentSource!.target);
    view.currentValues = newOperationHandoverForm(
      view.operation,
      view.currentSource!,
    );
    view.conflict = true;
    view.canSave = false;
    view.canSubmit = false;
    view.canStartFresh = true;
    const store = storage(view),
      session = await openOperationHandoverSession(
        handoverIdentity(),
        store.channel,
      );
    expect(session.view.values).toEqual(view.values);
    await expect(
      session.save(handoverCompleteValues('handover_save')),
    ).rejects.toThrow('complete current source');
    await session.startFresh();
    expect(session.view.values).toEqual(view.currentValues);
    expect(session.view.source.checklist).toEqual(view.source.checklist);
    expect(store.channel.exchange.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'startFresh',
      target: view.currentTarget,
      values: view.currentValues,
    });
  });
  it('pins reviewed templates for creation while retaining exact original template selection', async () => {
    const view = handoverNativeView('handover_create');
    view.currentTemplates[0]!.version++;
    view.conflict = true;
    view.canSave = false;
    view.canSubmit = false;
    view.canStartFresh = true;
    const store = storage(view),
      session = await openOperationHandoverSession(
        handoverIdentity('handover_create'),
        store.channel,
      );
    await expect(session.submit()).rejects.toThrow();
    expect(session.view.values).toEqual(view.values);
    await session.startFresh();
    expect(session.view.templates[0]!.version).toBe(
      view.currentTemplates[0]!.version,
    );
    expect(session.view.values).toEqual(view.currentValues);
  });
  it('performs one explicit receipt-only check then reopens after a lost response without another mutation', async () => {
    const initial = handoverNativeView('handover_approve');
    const store = storage({
      ...initial,
      status: 'sending',
      canSave: false,
      canSubmit: false,
      submissionId: handoverSubmission,
    });
    const session = await openOperationHandoverSession(
      handoverIdentity('handover_approve'),
      store.channel,
    );
    expect(store.channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
    ]);
    store.channel.exchange.mockImplementationOnce(async () => {
      store.set({
        ...store.view,
        status: 'done',
        receipt: handoverReceipt(store.view),
      });
      throw Error('receipt response lost');
    });
    await expect(session.checkReceipt()).rejects.toThrow(
      'receipt response lost',
    );
    await expect(session.checkReceipt()).rejects.toThrow('reopened');
    expect(
      (
        await openOperationHandoverSession(
          handoverIdentity('handover_approve'),
          store.channel,
        )
      ).view.status,
    ).toBe('done');
    expect(store.channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'checkReceipt',
      'read',
    ]);
  });
  it('ignores stale action replies after closure and blocks getters and future writes', async () => {
    const store = storage(handoverNativeView('handover_save', null)),
      session = await openOperationHandoverSession(
        handoverIdentity(),
        store.channel,
      ),
      hold = deferred<unknown>();
    store.channel.exchange.mockImplementationOnce(async () => hold.promise);
    const save = session.save(handoverCompleteValues('handover_save'));
    await Promise.resolve();
    session.close();
    hold.resolve(handoverNativeView());
    await expect(save).rejects.toThrow('reopened');
    expect(() => session.view).toThrow();
    expect(() =>
      session.save(handoverCompleteValues('handover_save')),
    ).toThrow();
  });
  it('rejects invented page cursors and repeated original identities', async () => {
    const item = { ...handoverIdentity(), title: 'Saved handover' },
      exchange = vi
        .fn<(r: Record<string, unknown>) => Promise<unknown>>()
        .mockResolvedValue({
          supported: true,
          saved: { items: [item], nextCursor: '4' },
        });
    const saved = openOperationHandoverSaved({ exchange });
    await expect(saved.read('4')).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
    await saved.read();
    await expect(saved.read('4')).rejects.toThrow();
    const history = openOperationHandoverHistory(handoverIdentity(), {
      exchange,
    });
    await expect(history.read('4')).rejects.toThrow();
  });
});
