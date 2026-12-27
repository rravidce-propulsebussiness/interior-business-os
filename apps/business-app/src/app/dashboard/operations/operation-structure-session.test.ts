import { describe, expect, it, vi } from 'vitest';
import {
  openOperationStructureHistory,
  openOperationStructureSaved,
  openOperationStructureSession,
} from './operation-structure-session';
import {
  decodeOperationStructureHistory,
  decodeOperationStructureView,
} from './operation-structure-native';
import {
  operationStructureCommand,
  operationStructureEmptyChoices,
  operationStructureOriginalSource,
} from './operation-structure-model';
import { newOperationStructureForm } from './operation-structure-form';
import type { OperationStructureView } from './operation-structure-native';
import {
  structureId,
  structureIdentity,
  structureReceipt,
  structureSubmission,
  structureView,
} from './operation-structure-ui.test-fixtures';

vi.mock('../phone-editor', () => ({ openOperationStructureChannel: vi.fn() }));
function native(initial = structureView()) {
  let view = structuredClone(initial),
    sequence = 1;
  const requests: Record<string, unknown>[] = [];
  const archive: unknown[] = [];
  const channel = {
    get view() {
      return view;
    },
    set view(value: OperationStructureView) {
      view = value;
    },
    requests,
    loseSave: false,
    loseSubmit: false,
    loseReceipt: false,
    async exchange(request: Record<string, unknown>): Promise<unknown> {
      requests.push(structuredClone(request));
      if (request.action === 'read') return structuredClone(view);
      if (request.action === 'history')
        return {
          supported: true,
          ...structureIdentity(view.operation, view.mode, view.recordId),
          history: { items: structuredClone(archive), nextCursor: null },
        };
      if (request.token !== view.token) throw Error('Token changed');
      if (request.action === 'save') {
        view.values = structuredClone(
          request.values,
        ) as OperationStructureView['values'];
        view.canSubmit = !!operationStructureCommand(
          view.operation,
          view.projectId,
          view.target,
          view.values!,
          view.currentSource!,
          view.currentChoices,
        );
        view.token = (++sequence).toString(16).padStart(64, '0');
        if (channel.loseSave) throw Error('Saved response lost');
      }
      if (request.action === 'submit') {
        view.status = 'pending';
        view.submissionId = String(request.submission);
        view.canSave = false;
        view.canSubmit = false;
        view.token = (++sequence).toString(16).padStart(64, '0');
        if (channel.loseSubmit) throw Error('Submit response lost');
      }
      if (request.action === 'checkReceipt') {
        view.receipt = structureReceipt(view, view.submissionId!);
        view.status = 'done';
        view.token = (++sequence).toString(16).padStart(64, '0');
        if (channel.loseReceipt) throw Error('Receipt response lost');
        return { ...structuredClone(view), receiptRequested: true };
      }
      if (request.action === 'start' || request.action === 'startFresh') {
        archive.push({
          id: 'b'.repeat(64),
          status: view.status,
          target: structuredClone(view.target),
          source: structuredClone(view.source),
          values: structuredClone(view.values),
          submissionId: view.submissionId,
          receipt: structuredClone(view.receipt),
        });
        view.target = structuredClone(view.currentTarget!);
        view.source = operationStructureOriginalSource(view.currentSource!);
        view.values = structuredClone(
          request.values,
        ) as OperationStructureView['values'];
        view.status = 'draft';
        view.conflict = false;
        view.submissionId = null;
        view.receipt = null;
        view.canSave = true;
        view.canSubmit = !!operationStructureCommand(
          view.operation,
          view.projectId,
          view.target,
          view.values!,
          view.currentSource!,
          view.currentChoices,
        );
        view.canStartCurrent = false;
        view.canStartFresh = false;
        view.token = (++sequence).toString(16).padStart(64, '0');
      }
      return structuredClone(view);
    },
  };
  return channel;
}
const notes = (view: OperationStructureView, value: string) => {
  if (!view.values || !('notes' in view.values))
    throw Error('Need editable note fixture');
  return { ...view.values, notes: value };
};
describe('structure immutable retained sessions', () => {
  it('serializes A to B to A while cloning each raw value before earlier saves finish', async () => {
    const store = native(),
      session = await openOperationStructureSession(structureIdentity(), store);
    const a = notes(session.view, '  first A  '),
      b = notes(session.view, ' second B ');
    const first = session.save(a),
      second = session.save(b),
      last = session.save(a);
    a.notes = 'Mutated caller object';
    b.notes = 'Mutated B';
    await Promise.all([first, second, last]);
    expect(
      store.requests
        .filter((request) => request.action === 'save')
        .map((request) => (request.values as { notes: string }).notes),
    ).toEqual(['  first A  ', ' second B ', '  first A  ']);
    expect(session.view.values).toMatchObject({ notes: '  first A  ' });
  });
  it('saves unfinished invalid raw values and permits reload without semantic coercion', async () => {
    const store = native(),
      session = await openOperationStructureSession(structureIdentity(), store);
    const raw = notes(session.view, '  unfinished\noriginal  ');
    if (
      !('planned_start' in raw) ||
      !('weight' in raw) ||
      !('assigned_to' in raw)
    )
      throw Error();
    raw.planned_start = '2026-02-';
    raw.weight = '0001.0000007';
    raw.assigned_to = ' unfinished person ';
    await session.save(raw);
    expect(session.view.canSubmit).toBe(false);
    await expect(session.submit()).rejects.toThrow('Save the original fields');
    session.close();
    const reopened = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    expect(reopened.view.values).toEqual(raw);
    expect(store.requests.some((request) => request.action === 'submit')).toBe(
      false,
    );
  });
  it('pins the complete identity and returns defensive copies of original values', async () => {
    const identity = structureIdentity(),
      store = native(),
      session = await openOperationStructureSession(identity, store);
    identity.recordId = structureId(77);
    identity.planId = structureId(78);
    const read = session.view;
    if (!read.values || !('notes' in read.values)) throw Error();
    read.values.notes = 'External mutation';
    await session.save(notes(session.view, 'Kept correct identity'));
    expect(store.requests[1]).toMatchObject(structureIdentity());
    expect(session.view.values).toMatchObject({
      notes: 'Kept correct identity',
    });
  });
  it('holds the session after a lost save response and recovers the saved raw original by explicit read', async () => {
    const store = native(),
      session = await openOperationStructureSession(structureIdentity(), store);
    store.loseSave = true;
    const raw = notes(session.view, '  Save reached native  ');
    await expect(session.save(raw)).rejects.toThrow('Saved response lost');
    expect(() => session.view).toThrow('reopened');
    store.loseSave = false;
    const recovered = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    expect(recovered.view.values).toEqual(raw);
    expect(store.requests.map((request) => request.action)).toEqual([
      'read',
      'save',
      'read',
    ]);
  });
  it('recovers a lost submit acknowledgement without creating another submission', async () => {
    const store = native(),
      session = await openOperationStructureSession(structureIdentity(), store);
    store.loseSubmit = true;
    await expect(session.submit()).rejects.toThrow('Submit response lost');
    const submission = store.view.submissionId;
    expect(submission).not.toBeNull();
    store.loseSubmit = false;
    const pending = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    await expect(pending.submit()).rejects.toThrow(
      'Review this structure change',
    );
    await expect(pending.checkReceipt()).rejects.toThrow('attempted original');
    store.view.status = 'review';
    const attempted = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    await attempted.checkReceipt();
    expect(attempted.view.receipt?.submissionId).toBe(submission);
    expect(
      store.requests.filter((request) => request.action === 'submit'),
    ).toHaveLength(1);
    expect(
      store.requests.filter((request) => request.action === 'checkReceipt'),
    ).toHaveLength(1);
  });
  it('does not retry a mutation after a lost receipt response and accepts the exact later receipt', async () => {
    const store = native();
    store.view.status = 'sending';
    store.view.submissionId = structureSubmission;
    store.view.canSave = false;
    store.view.canSubmit = false;
    const session = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    store.loseReceipt = true;
    await expect(session.checkReceipt()).rejects.toThrow(
      'Receipt response lost',
    );
    expect(() => session.view).toThrow('reopened');
    const recovered = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    expect(recovered.view.status).toBe('done');
    expect(recovered.view.receipt?.submissionId).toBe(structureSubmission);
    expect(store.requests.map((request) => request.action)).toEqual([
      'read',
      'checkReceipt',
      'read',
    ]);
  });
  it('requires an explicit fresh start after source review and retains the earlier raw preparation in history', async () => {
    const store = native();
    const original = structuredClone(store.view.values);
    store.view.currentSource!.target = {
      ...store.view.target,
      context: structureId(1) + ':' + 'b'.repeat(32),
    };
    store.view.currentTarget = store.view.currentSource!.target;
    store.view.currentSource!.record!.notes = '  Reviewed newer notes  ';
    store.view.currentValues = newOperationStructureForm(
      store.view.operation,
      store.view.projectId,
      store.view.planId,
      store.view.currentSource!,
    );
    store.view.conflict = true;
    store.view.canSave = false;
    store.view.canSubmit = false;
    store.view.canStartFresh = true;
    const session = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    expect(session.view.values).toEqual(original);
    expect(store.requests).toHaveLength(1);
    await expect(
      session.save(notes(session.view, 'Unreviewed overwrite')),
    ).rejects.toThrow('Review this structure change');
    await session.startFresh();
    expect(session.view.values).toMatchObject({
      notes: '  Reviewed newer notes  ',
    });
    expect((await session.history()).items[0]!.values).toEqual(original);
    expect(
      store.requests.filter((request) => request.action === 'startFresh'),
    ).toHaveLength(1);
  });
  it('never recycles a terminal creation identity as another new record', async () => {
    const identity = structureIdentity('save_project_tasks', 'creation'),
      store = native(structureView(identity));
    store.view.status = 'done';
    store.view.submissionId = structureSubmission;
    store.view.receipt = structureReceipt(store.view);
    store.view.canSave = false;
    store.view.canSubmit = false;
    const session = await openOperationStructureSession(identity, store);
    await expect(session.startCurrent()).rejects.toThrow('Review the current');
    expect(store.requests).toHaveLength(1);
    expect(() =>
      decodeOperationStructureView(
        { ...store.view, canStartCurrent: true },
        identity,
      ),
    ).toThrow();
  });
  it('permits original inspection and receipt recovery after current authoring inventories are revoked', async () => {
    const store = native();
    store.view.status = 'sending';
    store.view.submissionId = structureSubmission;
    store.view.canSave = false;
    store.view.canSubmit = false;
    store.view.currentSource = null;
    store.view.currentTarget = null;
    store.view.currentValues = null;
    store.view.currentChoices = operationStructureEmptyChoices();
    const session = await openOperationStructureSession(
      structureIdentity(),
      store,
    );
    await session.checkReceipt();
    expect(session.view.receipt).not.toBeNull();
    expect(session.view.currentSource).toBeNull();
    expect(Object.keys(session.view.source).sort()).toEqual([
      'entity',
      'fieldPolicy',
      'record',
    ]);
    await expect(
      session.save(notes(session.view, 'No authority')),
    ).rejects.toThrow('Review this structure change');
  });
  it.each(['planId', 'recordId', 'mode', 'operation', 'projectId'] as const)(
    'holds a reply that substitutes %s',
    async (key) => {
      const view = structureView();
      const reply: Record<string, unknown> = structuredClone(view);
      reply[key] =
        key === 'mode'
          ? 'creation'
          : key === 'operation'
            ? 'save_work_packages'
            : structureId(77);
      await expect(
        openOperationStructureSession(structureIdentity(), {
          exchange: async () => reply,
        }),
      ).rejects.toThrow();
    },
  );
  it('holds leaked original context, altered source provenance and fabricated completed receipts', () => {
    const identity = structureIdentity(),
      view = structureView();
    expect(() =>
      decodeOperationStructureView(
        { ...view, source: { ...view.source, plan: view.currentSource!.plan } },
        identity,
      ),
    ).toThrow();
    expect(() =>
      decodeOperationStructureView(
        { ...view, choices: view.currentChoices },
        identity,
      ),
    ).toThrow();
    expect(() =>
      decodeOperationStructureView(
        {
          ...view,
          status: 'done',
          submissionId: structureSubmission,
          canSave: false,
          canSubmit: false,
        },
        identity,
      ),
    ).toThrow();
    const swapped = structuredClone(view);
    swapped.source.record!.project_id = structureId(77);
    expect(() => decodeOperationStructureView(swapped, identity)).toThrow();
  });
  it('discards a pending reply when the mounted session is closed', async () => {
    const store = native();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const session = await openOperationStructureSession(structureIdentity(), {
      exchange: async (request) => {
        if (request.action === 'save') await gate;
        return store.exchange(request);
      },
    });
    const saving = session.save(
      notes(session.view, 'Retained after navigation'),
    );
    await Promise.resolve();
    session.close();
    release!();
    await expect(saving).rejects.toThrow('reopened');
    expect(() => session.view).toThrow('reopened');
  });
  it('rejects a completed history row without its exact original receipt and source', () => {
    const identity = structureIdentity(),
      view = structureView();
    const item = {
      id: 'b'.repeat(64),
      status: 'done',
      target: view.target,
      source: view.source,
      values: view.values,
      submissionId: structureSubmission,
      receipt: structureReceipt(view),
    };
    const reply = {
      supported: true,
      ...identity,
      history: { items: [item], nextCursor: null },
    };
    expect(decodeOperationStructureHistory(reply, identity).items).toHaveLength(
      1,
    );
    expect(() =>
      decodeOperationStructureHistory(
        {
          ...reply,
          history: { items: [{ ...item, receipt: null }], nextCursor: null },
        },
        identity,
      ),
    ).toThrow();
    expect(() =>
      decodeOperationStructureHistory(
        {
          ...reply,
          history: {
            items: [
              { ...item, source: { ...item.source, keptReferences: [] } },
            ],
            nextCursor: null,
          },
        },
        identity,
      ),
    ).toThrow();
  });
  it('holds repeated saved-list cursors and duplicated original history pages', async () => {
    const identity = structureIdentity(),
      item = { ...identity, title: 'Saved task preparation' };
    const saved = openOperationStructureSaved({
      exchange: async () => ({
        supported: true,
        saved: { items: [item], nextCursor: '4' },
      }),
    });
    await saved.read();
    await expect(saved.read('4')).rejects.toThrow();
    await expect(saved.read()).rejects.toThrow();
    const view = structureView(),
      archive = {
        id: 'b'.repeat(64),
        status: 'draft',
        target: view.target,
        source: view.source,
        values: view.values,
        submissionId: null,
        receipt: null,
      };
    const history = openOperationStructureHistory(identity, {
      exchange: async () => ({
        supported: true,
        ...identity,
        history: { items: [archive], nextCursor: '4' },
      }),
    });
    await history.read();
    await expect(history.read('4')).rejects.toThrow();
  });
});
