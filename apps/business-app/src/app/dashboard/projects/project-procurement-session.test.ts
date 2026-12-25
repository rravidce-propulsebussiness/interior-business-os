import { describe, it, expect, vi } from 'vitest';
import {
  openProjectProcurementSession,
  readProjectProcurementHistory,
  openProjectProcurementSaved,
} from './project-procurement-session';
import { decodeProjectProcurementView } from './project-procurement-native';
import {
  projectProcurementCommand,
  projectProcurementIndex,
  selectProjectProcurement,
  canEditProjectProcurement,
  canSubmitProjectProcurement,
  type ProjectProcurementView,
  type ProjectProcurementForm,
  type ProjectProcurementOperation,
} from './project-procurement-model';
import {
  identity,
  nativeView,
  doneView,
  provider,
  other,
  input,
  cashInput,
  submissionId,
} from './project-procurement.test-fixtures';
vi.mock('../phone-editor', () => ({
  openProjectProcurementChannel: () => {
    throw Error('No native procurement transport');
  },
}));
const operations = [
  'material_order_permission',
  'material_homeowner_cash',
] as const;
function native(
  operation: ProjectProcurementOperation,
  initial = nativeView(operation),
) {
  let view = structuredClone(initial),
    count = 1,
    lost: string | null = null;
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      expect(request.operation).toBe(operation);
      expect(request.projectId).toBe(view.projectId);
      expect(request.recordId).toBe(view.recordId);
      if (
        ['save', 'submit', 'start', 'startFresh'].includes(
          String(request.action),
        )
      ) {
        expect(request.token).toBe(view.token);
        view.token = String(++count).padStart(64, '0');
      }
      if (request.action === 'save') {
        view.values = structuredClone(request.values) as ProjectProcurementForm;
        view.canSubmit = !!projectProcurementCommand(
          view,
          view.target,
          view.values,
          view,
        );
      }
      if (request.action === 'submit')
        Object.assign(view, {
          status: 'pending',
          submissionId: request.submission,
          canSave: false,
          canSubmit: false,
        });
      if (request.action === 'start' || request.action === 'startFresh')
        Object.assign(view, {
          target: structuredClone(view.currentTarget),
          values: structuredClone(request.values),
          status: 'draft',
          conflict: false,
          canSave: true,
          canSubmit: false,
          canStartCurrent: false,
          canStartFresh: false,
          submissionId: null,
          receipt: null,
        });
      if (lost === request.action) {
        lost = null;
        throw Error('Original reply was lost');
      }
      return {
        ...structuredClone(view),
        ...(request.action === 'checkReceipt'
          ? { receiptRequested: true }
          : {}),
      };
    },
  );
  return {
    exchange,
    get view() {
      return view;
    },
    set view(next: ProjectProcurementView) {
      view = next;
    },
    lose: (action: string) => {
      lost = action;
    },
  };
}
describe.each(operations)('retained procurement session %s', (operation) => {
  it('keeps unfinished raw inputs without queueing or applying day/member validation to save', async () => {
    const channel = native(operation),
      session = await openProjectProcurementSession(
        identity(operation),
        channel,
      );
    const raw =
      operation === 'material_order_permission'
        ? { user_id: ' employee unfinished ', allowed: 'fal' }
        : {
            ...cashInput.values,
            amount: '1e',
            paid_date: '2026-12-',
            note: '  unfinished\n',
          };
    await session.save(raw);
    expect(session.view.values).toEqual(raw);
    expect(session.view.canSubmit).toBe(false);
    await expect(session.submit()).rejects.toThrow('complete');
    expect(channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
    ]);
  });
  it('serializes A→B→A and pins caller objects before native acknowledgement', async () => {
    const channel = native(operation),
      owner = identity(operation),
      session = await openProjectProcurementSession(owner, channel);
    owner.projectId = other;
    const a =
      operation === 'material_order_permission'
        ? { user_id: input.values.user_id, allowed: 'true' }
        : { ...cashInput.values, note: '  first original ' };
    const b =
      operation === 'material_order_permission'
        ? { ...a, allowed: 'false' }
        : { ...a, note: 'B' };
    const one = session.save(a),
      two = session.save(b),
      three = session.save(a);
    Object.assign(a, { note: 'caller changed', allowed: 'caller changed' });
    await Promise.all([one, two, three]);
    const written = channel.exchange.mock.calls
      .filter(([r]) => r.action === 'save')
      .map(([r]) => r.values);
    expect(written).toHaveLength(3);
    expect(written[0]).toEqual(written[2]);
    expect(written[1]).not.toEqual(written[2]);
  });
  it('holds a lost save response and requires explicit reopen rather than blind retry', async () => {
    const channel = native(operation),
      session = await openProjectProcurementSession(
        identity(operation),
        channel,
      ),
      raw =
        operation === 'material_order_permission'
          ? { ...input.values, allowed: 'true' }
          : { ...cashInput.values, note: 'new retained note' };
    channel.lose('save');
    await expect(session.save(raw)).rejects.toThrow('lost');
    await expect(session.save(raw)).rejects.toThrow('Reopen');
    const reopened = await openProjectProcurementSession(
      identity(operation),
      channel,
    );
    expect(reopened.view.values).toEqual(raw);
    expect(
      channel.exchange.mock.calls.filter(([r]) => r.action === 'save'),
    ).toHaveLength(1);
  });
  it('queues one immutable UUID and recovers a lost queue reply by read only', async () => {
    const channel = native(operation),
      session = await openProjectProcurementSession(
        identity(operation),
        channel,
      );
    channel.lose('submit');
    await expect(session.submit()).rejects.toThrow('lost');
    await expect(session.submit()).rejects.toThrow('Reopen');
    const reopened = await openProjectProcurementSession(
      identity(operation),
      channel,
    );
    expect(reopened.view.status).toBe('pending');
    expect(reopened.view.values).toEqual(
      operation === 'material_order_permission'
        ? input.values
        : cashInput.values,
    );
    expect(
      channel.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('requires an explicit current restart and archives using a stable request UUID', async () => {
    const channel = native(operation, doneView(operation)),
      session = await openProjectProcurementSession(
        identity(operation),
        channel,
      );
    await session.startCurrent();
    const call = channel.exchange.mock.calls.find(
      ([r]) => r.action === 'start',
    )![0];
    expect(call.request).toMatch(/^[a-f0-9-]{36}$/);
    expect(call).not.toHaveProperty('restart');
    expect(call.values).toEqual(nativeView(operation).currentValues);
    expect(session.view.submissionId).toBeNull();
    expect(session.view.canSubmit).toBe(false);
  });
  it('blocks source substitution and uses current source selection only after review', () => {
    const view = nativeView(operation),
      selection = selectProjectProcurement(
        projectProcurementIndex(provider()),
        identity(operation),
      );
    expect(canEditProjectProcurement(view, selection)).toBe(true);
    expect(canSubmitProjectProcurement(view, selection, view.values!)).toBe(
      true,
    );
    expect(
      canEditProjectProcurement({ ...view, projectId: other }, selection),
    ).toBe(false);
    expect(
      canEditProjectProcurement(
        {
          ...view,
          target: { ...view.target, version: view.target.version + 1 },
        },
        selection,
      ),
    ).toBe(false);
    expect(() =>
      decodeProjectProcurementView(
        { ...view, recordId: other },
        identity(operation),
      ),
    ).toThrow();
    const original = doneView(operation);
    expect(() =>
      decodeProjectProcurementView(
        { ...original, receipt: { ...original.receipt, submissionId: other } },
        identity(operation),
      ),
    ).toThrow();
  });
});
describe('procurement recovery and independent grants', () => {
  it('keeps cash receipt recovery independent from today and current editable source existence', async () => {
    const id = identity('material_homeowner_cash'),
      original = doneView(id.operation),
      held = {
        ...original,
        status: 'review' as const,
        receipt: null,
        currentTarget: null,
        canStartCurrent: false,
        policy: { today: '2020-01-01', maxDate: '2020-01-01' },
      };
    const channel = native(id.operation, held),
      session = await openProjectProcurementSession(id, channel);
    channel.view = { ...held, status: 'done', receipt: original.receipt };
    await session.checkReceipt();
    expect(session.view.receipt).toEqual(original.receipt);
    expect(channel.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'checkReceipt',
    ]);
  });
  it('keeps raw cash editing available while only submission checks the paid-day bound', () => {
    const id = identity('material_homeowner_cash'),
      view = nativeView(id.operation),
      props = provider();
    props.materialCashPolicy = { today: '2020-01-01', maxDate: '2020-01-01' };
    const selection = selectProjectProcurement(
      projectProcurementIndex(props),
      id,
    );
    expect(canEditProjectProcurement(view, selection)).toBe(true);
    expect(canSubmitProjectProcurement(view, selection, view.values!)).toBe(
      false,
    );
  });
  it('rejects stale team membership while another operation remains independent', () => {
    const p = provider();
    p.materialOrderPermissionMembers = [];
    p.materialOrderPermissionSource = {
      ...p.materialOrderPermissionSource!,
      submit: false,
    };
    const index = projectProcurementIndex(p);
    expect(
      canEditProjectProcurement(
        nativeView('material_order_permission'),
        selectProjectProcurement(index, identity('material_order_permission')),
      ),
    ).toBe(false);
    expect(
      canEditProjectProcurement(
        nativeView('material_homeowner_cash'),
        selectProjectProcurement(index, identity('material_homeowner_cash')),
      ),
    ).toBe(true);
  });
  it('validates each original history receipt and rejects a mismatched operation or duplicate archive', async () => {
    const id = identity('material_homeowner_cash'),
      view = doneView(id.operation),
      item = {
        id: 'a'.repeat(64),
        status: 'done' as const,
        target: view.target,
        values: view.values,
        submissionId,
        receipt: view.receipt,
      };
    const reply = {
        supported: true,
        ...id,
        history: { items: [item], nextCursor: null },
      },
      channel = { exchange: vi.fn(async () => structuredClone(reply)) };
    expect(
      (await readProjectProcurementHistory(id, '', channel)).items[0]?.values,
    ).toEqual(cashInput.values);
    reply.history.items.push(item);
    await expect(
      readProjectProcurementHistory(id, '', channel),
    ).rejects.toThrow('Earlier');
    reply.history.items = [
      { ...item, receipt: { ...view.receipt!, submissionId: other } },
    ];
    await expect(
      readProjectProcurementHistory(id, '', channel),
    ).rejects.toThrow('Earlier');
  });
  it('saved discovery validates operation and record identity without opening or writing a command', async () => {
    const channel = {
      exchange: vi.fn(async () => ({
        supported: true,
        saved: {
          items: [
            {
              ...identity('material_order_permission'),
              title: 'Ordering rights',
            },
          ],
          nextCursor: null,
        },
      })),
    };
    expect(
      (await openProjectProcurementSaved(channel).read()).items,
    ).toHaveLength(1);
    expect(channel.exchange).toHaveBeenCalledExactlyOnceWith({
      action: 'list',
    });
    channel.exchange.mockResolvedValue({
      supported: true,
      saved: {
        items: [
          {
            ...identity('material_order_permission'),
            recordId: other,
            title: 'Other',
          },
        ],
        nextCursor: null,
      },
    });
    await expect(openProjectProcurementSaved(channel).read()).rejects.toThrow(
      'Saved',
    );
  });
});
