import { describe, it, expect, vi } from 'vitest';
import {
  openProjectMaterialTransitionSession,
  openProjectMaterialTransitionSaved,
  readProjectMaterialTransitionHistory,
} from './project-material-transition-session';
import { decodeProjectMaterialTransitionView } from './project-material-transition-native';
import {
  canEditProjectMaterialTransition,
  canSubmitProjectMaterialTransition,
  projectMaterialTransitionCommand,
  projectMaterialTransitionIndex,
  selectProjectMaterialTransition,
  type ProjectMaterialTransitionView,
} from './project-material-transition-model';
import { newProjectMaterialTransitionForm } from './project-material-transition-schema';
import type { ProjectMaterialTransitionForm } from './project-material-transition-types';
import {
  form,
  nativeView,
  doneView,
  provider,
  projectId,
  materialId,
  other,
  receipt,
  target,
} from './project-material-transition.test-fixtures';
vi.mock('../phone-editor', () => ({
  openProjectMaterialTransitionChannel: () => {
    throw Error('Material native capability unavailable');
  },
}));
function native(initial = nativeView()) {
  let view = structuredClone(initial),
    generation = 1;
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (
        ['save', 'submit', 'start', 'startFresh'].includes(
          String(request.action),
        )
      ) {
        if (request.token !== view.token) throw Error('Source changed');
        view.token = (++generation).toString(16).padStart(64, '0');
      }
      if (request.action === 'save') {
        view.values = structuredClone(
          request.values,
        ) as ProjectMaterialTransitionForm;
        view.canSubmit = !!projectMaterialTransitionCommand(
          projectId,
          view.target,
          view.values,
          view.policy,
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
          target: view.currentTarget,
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
    set view(next: ProjectMaterialTransitionView) {
      view = next;
    },
  };
}
const open = (n: ReturnType<typeof native>) =>
  openProjectMaterialTransitionSession(projectId, materialId, n);
describe('retained material session and exact native boundaries', () => {
  it('opening only reads and absent capability fails visibly', async () => {
    const n = native({ ...nativeView(), values: null, canSubmit: false });
    const s = await open(n);
    expect(s.view.values).toBeNull();
    expect(n.exchange.mock.calls).toEqual([
      [{ action: 'read', projectId, materialId }],
    ]);
    await expect(
      openProjectMaterialTransitionSession(projectId, materialId),
    ).rejects.toThrow('capability');
  });
  it('retains invalid raw strings then reopens them without queueing', async () => {
    const n = native();
    const s = await open(n);
    const raw = {
      ...form(),
      order_amount: '1e+',
      delivery_date: '2026-13-',
      reference: '  Keep original\n',
      received_quantity: '00.',
    };
    await s.save(raw);
    expect((await open(n)).view.values).toEqual(raw);
    expect(s.view.canSubmit).toBe(false);
    await expect(s.submit()).rejects.toThrow();
    expect(n.exchange.mock.calls.every(([r]) => r.action !== 'submit')).toBe(
      true,
    );
  });
  it('serializes A to B to A against the latest acknowledged raw copy', async () => {
    const n = native();
    const original = n.exchange.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    n.exchange.mockImplementation(async (request) => {
      if (
        request.action === 'save' &&
        (request.values as ProjectMaterialTransitionForm).reference === 'B'
      )
        await held;
      return original(request);
    });
    const s = await open(n);
    const a = form(),
      b = { ...a, reference: 'B' };
    const first = s.save(b),
      second = s.save(a);
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(
      n.exchange.mock.calls
        .filter(([r]) => r.action === 'save')
        .map(([r]) => r.values),
    ).toEqual([b, a]);
    expect(s.view.values).toEqual(a);
  });
  it.each(['storage full', 'lost storage acknowledgement'])(
    'retains visible original and stops writes after %s',
    async (message) => {
      const n = native();
      const s = await open(n);
      n.exchange.mockRejectedValueOnce(Error(message));
      await expect(s.save({ ...form(), reference: 'Changed' })).rejects.toThrow(
        message,
      );
      await expect(s.submit()).rejects.toThrow('retained');
      expect(s.view.values).toEqual(form());
    },
  );
  it('pins request values before a caller mutates its object', async () => {
    const n = native(),
      s = await open(n),
      raw = form();
    raw.reference = 'Pinned supplier';
    const write = s.save(raw);
    raw.reference = 'Later mutation';
    await write;
    expect(s.view.values!.reference).toBe('Pinned supplier');
  });
  it('queues exactly once and freezes repeated clicks and raw mutations', async () => {
    const n = native(),
      s = await open(n);
    await s.submit();
    await expect(s.submit()).rejects.toThrow();
    await expect(s.save(form())).rejects.toThrow();
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
    expect(s.view.status).toBe('pending');
  });
  it('uncertain submission never resends from the same session', async () => {
    const n = native(),
      s = await open(n);
    const original = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      const result = await original(r);
      if (r.action === 'submit') throw Error('lost queue reply');
      return result;
    });
    await expect(s.submit()).rejects.toThrow('lost');
    await expect(s.submit()).rejects.toThrow('retained');
    expect((await open(n)).view.status).toBe('pending');
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it('current restart seeds reviewed canonical facts only after durable acknowledgement', async () => {
    const n = native(doneView()),
      s = await open(n);
    const previous = s.view.values;
    const original = n.exchange.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    n.exchange.mockImplementation(async (r) => {
      if (r.action === 'start') await held;
      return original(r);
    });
    const starting = s.startCurrent();
    expect(s.view.values).toEqual(previous);
    release();
    await starting;
    expect(s.view.values).toEqual(doneView().currentValues);
    expect(s.view.values!.action).toBe('');
    expect(s.view.submissionId).toBeNull();
  });
  it('does not start a second command before original acknowledgment', async () => {
    const n = native(),
      s = await open(n);
    await s.submit();
    await expect(s.startCurrent()).rejects.toThrow();
  });
  it('missing current material permits original receipt review without write flags', async () => {
    const n = native({
      ...doneView(),
      currentTarget: null,
      currentValues: newProjectMaterialTransitionForm(),
      actions: [],
      canStartCurrent: false,
      policy: null,
    });
    const s = await open(n);
    expect(s.view.receipt).toEqual(receipt());
    await expect(s.startCurrent()).rejects.toThrow();
  });
  it('adopts only the exact original reconciled receipt', async () => {
    const held = {
        ...doneView(),
        status: 'review' as const,
        canStartCurrent: false,
        receipt: null,
      },
      n = native(held),
      s = await open(n);
    n.view = doneView();
    await s.checkReceipt();
    expect(s.view.status).toBe('done');
    expect(s.view.receipt).toEqual(receipt());
  });
  it.each(['project', 'raw', 'result', 'submission'])(
    'rejects a mismatched original receipt %s',
    async (kind) => {
      const n = native({
          ...doneView(),
          status: 'review',
          canStartCurrent: false,
          receipt: null,
        }),
        s = await open(n);
      const changed = doneView();
      if (kind === 'project') changed.receipt!.projectId = other;
      if (kind === 'raw') changed.receipt!.values.reference = 'Other supplier';
      if (kind === 'result') changed.receipt!.result.orderAmount = '999.00';
      if (kind === 'submission') changed.receipt!.submissionId = other;
      n.view = changed;
      await expect(s.checkReceipt()).rejects.toThrow();
      expect(s.view.status).toBe('review');
    },
  );
  it('does not accept native restart on an unchanged source or editable missing source', () => {
    expect(() =>
      decodeProjectMaterialTransitionView(
        { ...doneView(), currentTarget: target },
        { projectId, materialId },
      ),
    ).toThrow();
    expect(() =>
      decodeProjectMaterialTransitionView(
        { ...nativeView(), currentTarget: null },
        { projectId, materialId },
      ),
    ).toThrow();
  });
  it('dated policy change holds submit but preserves current raw editing', () => {
    const index = projectMaterialTransitionIndex(provider()),
      selected = selectProjectMaterialTransition(index, projectId, materialId)!;
    expect(
      canSubmitProjectMaterialTransition(nativeView(), selected, form()),
    ).toBe(true);
    const newPolicy = {
      today: '2026-12-24',
      minDate: '2026-12-24',
      maxDate: '2027-12-24',
    };
    const next = selectProjectMaterialTransition(
      projectMaterialTransitionIndex({ ...provider(), policy: newPolicy }),
      projectId,
      materialId,
    )!;
    expect(next.scope).toBe(selected.scope);
    expect(canEditProjectMaterialTransition(nativeView(), next)).toBe(true);
    expect(canSubmitProjectMaterialTransition(nativeView(), next, form())).toBe(
      false,
    );
  });
  it('retained discovery and history are read-only and require exact project identity', async () => {
    const exchange = vi.fn(async (r: Record<string, unknown>) =>
      r.action === 'list'
        ? {
            supported: true,
            saved: {
              items: [{ projectId, materialId, item: target.item }],
              next: null,
            },
          }
        : {
            supported: true,
            projectId,
            materialId,
            history: {
              items: [
                { id: 'b'.repeat(64), status: 'done', target, values: form() },
              ],
              next: null,
            },
          },
    );
    expect(
      (await openProjectMaterialTransitionSaved({ exchange }).read()).items,
    ).toHaveLength(1);
    expect(
      (
        await readProjectMaterialTransitionHistory(projectId, materialId, '', {
          exchange,
        })
      ).items,
    ).toHaveLength(1);
    expect(exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'list',
      'history',
    ]);
  });
});
