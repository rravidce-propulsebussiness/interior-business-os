import { describe, expect, it, vi } from 'vitest';
import {
  openOperationPlanHistory,
  openOperationPlanSaved,
  openOperationPlanSession,
} from './operation-plan-session';
import {
  operationPlanCommand,
  type OperationPlanRawForm,
} from './operation-plan-model';
import {
  newOperationPlanForm,
  operationPlanCreateFormSchema,
  operationPlanStatusFormSchema,
} from './operation-plan-schema';
import type { OperationPlanView } from './operation-plan-native';
import {
  planCompleteValues,
  planIdentity,
  planNativeView,
  planOtherContract,
  planReceipt,
  planSubmission,
} from './operation-plan-ui.test-fixtures';
function storage(initial = planNativeView()) {
  let view = structuredClone(initial);
  const exchange = vi.fn<
    (request: Record<string, unknown>) => Promise<unknown>
  >(async (request) => {
    if (request.action === 'save') {
      const values = structuredClone(request.values) as OperationPlanRawForm;
      view = {
        ...view,
        token: 'b'.repeat(64),
        values,
        canSubmit: !!operationPlanCommand(
          view.operation,
          view.projectId,
          view.target,
          values,
          view.source,
          view.managers,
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
        managers: structuredClone(view.currentManagers),
        target: structuredClone(view.currentTarget!),
        values: structuredClone(request.values) as OperationPlanRawForm,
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
    set(next: OperationPlanView) {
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
describe('retained execution plan sessions', () => {
  it('clones raw text and invalid dates before serialized saves and preserves A to B to A', async () => {
    const store = storage(planNativeView('plan_create', null)),
      session = await openOperationPlanSession(
        planIdentity('plan_create'),
        store.channel,
      );
    const a = operationPlanCreateFormSchema.parse(
      planCompleteValues('plan_create'),
    );
    a.planned_start = '2026-02-';
    await session.save(a);
    const hold = deferred<unknown>(),
      head = store.channel.exchange.getMockImplementation()!;
    store.channel.exchange.mockImplementationOnce(async (request) => {
      await hold.promise;
      return head(request);
    });
    const b = { ...a, notes: ' B  ' };
    const first = session.save(b),
      second = session.save(a);
    b.notes = 'caller overwrite';
    hold.resolve(undefined);
    await Promise.all([first, second]);
    expect(store.view.values).toEqual(a);
    expect(
      store.channel.exchange.mock.calls
        .filter(([r]) => r.action === 'save')
        .map(([r]) => (r.values as typeof a).notes),
    ).toEqual([a.notes, ' B  ', a.notes]);
    expect(store.view.canSubmit).toBe(false);
  });
  it('keeps another plan preparation independent while an earlier plan create is pending', async () => {
    const aStore = storage(planNativeView('plan_create')),
      bStore = storage(planNativeView('plan_create', null, planOtherContract));
    const first = await openOperationPlanSession(
      planIdentity('plan_create'),
      aStore.channel,
    );
    await first.submit();
    const second = await openOperationPlanSession(
      planIdentity('plan_create', planOtherContract),
      bStore.channel,
    );
    const raw = {
      contract_id: ' unfinished contract ',
      manager_id: 'partial',
      planned_start: '2026-02-',
      planned_end: '',
      notes: '  independent raw  ',
    };
    await second.save(raw);
    expect(first.view.status).toBe('pending');
    expect(second.view.values).toEqual(raw);
    expect(first.view.recordId).not.toBe(second.view.recordId);
    await expect(first.startCurrent()).rejects.toThrow();
  });
  it('holds a lost approval response and recovers both exact execution plan and plan results without resubmission', async () => {
    const store = storage(planNativeView('plan_approve')),
      session = await openOperationPlanSession(
        planIdentity('plan_approve'),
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
      receipt: planReceipt(store.view, store.view.submissionId!),
    });
    const reopened = await openOperationPlanSession(
      planIdentity('plan_approve'),
      store.channel,
    );
    expect(reopened.view.receipt?.result).toMatchObject({
      status: 'approved',
      planStatus: 'planning',
      planVersion: 7,
      revisionVersion: 5,
    });
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('quarantines a wrong raw save acknowledgment and refuses queued followups', async () => {
    const store = storage(planNativeView('plan_status', null)),
      session = await openOperationPlanSession(planIdentity(), store.channel);
    const raw = operationPlanStatusFormSchema.parse(
      planCompleteValues('plan_status'),
    );
    store.channel.exchange.mockResolvedValueOnce({
      ...planNativeView(),
      values: { ...raw, reason: 'different' },
    });
    const save = session.save(raw),
      next = session.save({ ...raw, reason: 'later' });
    await expect(save).rejects.toThrow('not confirmed');
    await expect(next).rejects.toThrow('reopened');
    expect(
      store.channel.exchange.mock.calls.filter(([r]) => r.action === 'save'),
    ).toHaveLength(1);
  });
  it('requires explicit fresh preparation after a source revision and retains the old raw until then', async () => {
    const view = planNativeView();
    view.currentSource!.target.planVersion++;
    view.currentSource!.plan!.version = view.currentSource!.target.planVersion;
    view.currentSource!.review!.plan.version =
      view.currentSource!.target.planVersion;
    view.currentSource!.target.context = view.target.context.replace(
      /a{32}$/,
      'b'.repeat(32),
    );
    view.currentSource!.plan!.notes = 'Current canonical note';
    view.currentSource!.review!.plan.notes = 'Current canonical note';
    view.currentTarget = structuredClone(view.currentSource!.target);
    view.currentValues = newOperationPlanForm(
      view.operation,
      view.currentSource!,
    );
    view.conflict = true;
    view.canSave = false;
    view.canSubmit = false;
    view.canStartFresh = true;
    const store = storage(view),
      session = await openOperationPlanSession(planIdentity(), store.channel);
    expect(session.view.values).toEqual(view.values);
    await expect(
      session.save(planCompleteValues('plan_status')),
    ).rejects.toThrow('complete current source');
    await session.startFresh();
    expect(session.view.values).toEqual(view.currentValues);
    expect(session.view.source.review?.tasks).toEqual(
      view.source.review?.tasks,
    );
    expect(store.channel.exchange.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'startFresh',
      target: view.currentTarget,
      values: view.currentValues,
    });
  });
  it('pins reviewed managers for creation while retaining the exact original manager selection', async () => {
    const view = planNativeView('plan_create');
    view.currentManagers[0]!.label = 'Reviewed manager label';
    view.conflict = true;
    view.canSave = false;
    view.canSubmit = false;
    view.canStartFresh = true;
    const store = storage(view),
      session = await openOperationPlanSession(
        planIdentity('plan_create'),
        store.channel,
      );
    await expect(session.submit()).rejects.toThrow();
    expect(session.view.values).toEqual(view.values);
    await session.startFresh();
    expect(session.view.managers[0]!.label).toBe(
      view.currentManagers[0]!.label,
    );
    expect(session.view.values).toEqual(view.currentValues);
  });
  it('performs one explicit receipt-only check then reopens after a lost response without another mutation', async () => {
    const initial = planNativeView('plan_approve');
    const store = storage({
      ...initial,
      status: 'sending',
      canSave: false,
      canSubmit: false,
      submissionId: planSubmission,
    });
    const session = await openOperationPlanSession(
      planIdentity('plan_approve'),
      store.channel,
    );
    expect(store.channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
    ]);
    store.channel.exchange.mockImplementationOnce(async () => {
      store.set({
        ...store.view,
        status: 'done',
        receipt: planReceipt(store.view),
      });
      throw Error('receipt response lost');
    });
    await expect(session.checkReceipt()).rejects.toThrow(
      'receipt response lost',
    );
    await expect(session.checkReceipt()).rejects.toThrow('reopened');
    expect(
      (
        await openOperationPlanSession(
          planIdentity('plan_approve'),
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
    const store = storage(planNativeView('plan_status', null)),
      session = await openOperationPlanSession(planIdentity(), store.channel),
      hold = deferred<unknown>();
    store.channel.exchange.mockImplementationOnce(async () => hold.promise);
    const save = session.save(planCompleteValues('plan_status'));
    await Promise.resolve();
    session.close();
    hold.resolve(planNativeView());
    await expect(save).rejects.toThrow('reopened');
    expect(() => session.view).toThrow();
    expect(() => session.save(planCompleteValues('plan_status'))).toThrow();
  });
  it('rejects invented page cursors and repeated original identities', async () => {
    const item = { ...planIdentity(), title: 'Saved execution plan' },
      exchange = vi
        .fn<(r: Record<string, unknown>) => Promise<unknown>>()
        .mockResolvedValue({
          supported: true,
          saved: { items: [item], nextCursor: '4' },
        });
    const saved = openOperationPlanSaved({ exchange });
    await expect(saved.read('4')).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
    await saved.read();
    await expect(saved.read('4')).rejects.toThrow();
    const history = openOperationPlanHistory(planIdentity(), {
      exchange,
    });
    await expect(history.read('4')).rejects.toThrow();
  });
});
