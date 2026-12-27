import { beforeEach, describe, expect, it, vi } from 'vitest';
import { target, policy } from './project-material-transition.test-fixtures';
import {
  newProjectMaterialTransitionForm,
  projectMaterialTransitionExpectedState,
} from './project-material-transition-schema';
import type { ProjectMaterialTransitionTarget } from './project-material-transition-types';
const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    organizationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  }),
  serverServices: async () => ({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: async () => ({ id: 'actor' }) },
  }),
}));
import {
  saveMaterialDelivery,
  saveMaterialOrderAmount,
  saveMaterialOrderPermission,
} from './[id]/site/material-delivery-actions';

const project = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let current: ProjectMaterialTransitionTarget;
function source() {
  return {
    organization_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    project_id: project,
    complete: true,
    can_submit: true,
    policy,
    reason: null,
    sources: [
      {
        ...current,
        actions:
          current.status === 'approved'
            ? ['place_outside_order']
            : ['update_eta', 'confirm_received', 'order_amount'],
        blockers: [],
        currentValues: newProjectMaterialTransitionForm(current),
      },
    ],
  };
}
function mutations() {
  return mock.rpc.mock.calls.filter(
    ([name]) => name !== 'project_material_transition_context',
  );
}
function form(action = 'place_outside_order') {
  const data = new FormData();
  data.set('material_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  data.set('action_type', action);
  data.set('reference', 'Supplier order 123');
  data.set('delivery_date', '2026-12-24');
  data.set('delivery_window', 'morning');
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  current = { ...target, materialId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
  mock.rpc.mockImplementation(async (name, args) => ({
    error: null,
    data:
      name === 'project_material_transition_context'
        ? source()
        : name === 'project_material_permission_set'
          ? { saved: true }
          : {
              organization_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
              project_id: project,
              material_id: current.materialId,
              submission_id: args.p_submission,
              target: args.p_target,
              values: args.p_values,
              result: projectMaterialTransitionExpectedState(
                args.p_target,
                args.p_values,
              ),
            },
  }));
});

describe('material delivery mutation boundaries', () => {
  it.each(['-1', '1.001', '1e2', '100000000.01', '0x10'])(
    'rejects invalid order amount %s before writing',
    async (amount) => {
      const data = form();
      data.set('order_amount', amount);
      expect(await saveMaterialDelivery(project, data)).toMatchObject({
        saved: false,
      });
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );

  it.each(['0', '-1', '0.0001', '1e2', '100000000.001'])(
    'rejects invalid receipt quantity %s before writing',
    async (quantity) => {
      const data = form('confirm_received');
      data.set('received_quantity', quantity);
      expect(await saveMaterialDelivery(project, data)).toMatchObject({
        saved: false,
      });
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );

  it('rejects an impossible calendar date before writing', async () => {
    const data = form();
    data.set('delivery_date', '2026-02-30');
    expect(await saveMaterialDelivery(project, data)).toMatchObject({
      saved: false,
    });
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('keeps success when cache refresh fails', async () => {
    mock.revalidate.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(await saveMaterialDelivery(project, form())).toMatchObject({
      saved: true,
    });
    expect(mutations().map(([name]) => name)).toEqual([
      'project_material_transition_commit',
    ]);
  });

  it('rejects status and details atomically without a separate status mutation', async () => {
    const data = form();
    data.set('order_amount', '100.25');
    mock.rpc
      .mockResolvedValueOnce({ data: source(), error: null })
      .mockResolvedValueOnce({
        error: { code: '23514', message: 'Material details rejected' },
      });
    const result = await saveMaterialDelivery(project, data);
    expect(result.saved).toBe(false);
    expect(result.message).toBe('Material details rejected');
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mutations().map(([name]) => name)).toEqual([
      'project_material_transition_commit',
    ]);
    expect(mock.revalidate).not.toHaveBeenCalled();
  });

  it('does not retry an uncertain first mutation', async () => {
    mock.rpc
      .mockResolvedValueOnce({ data: source(), error: null })
      .mockRejectedValueOnce(Error('Lost response'));
    const result = await saveMaterialDelivery(project, form());
    expect(result.saved).toBe(false);
    expect(result.message).toContain('outcome could not be confirmed');
    expect(mutations()).toHaveLength(1);
  });

  it.each([null, {}, { saved: false }, true, { saved: true, extra: true }])(
    'holds an unconfirmed delivery and never sends its details %#',
    async (data) => {
      const order = form();
      order.set('order_amount', '120.50');
      mock.rpc
        .mockResolvedValueOnce({ data: source(), error: null })
        .mockResolvedValueOnce({ data, error: null });
      const result = await saveMaterialDelivery(project, order);
      expect(result.saved).toBe(false);
      expect(result.message).toContain('outcome could not be confirmed');
      expect(mutations().map(([name]) => name)).toEqual([
        'project_material_transition_commit',
      ]);
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it('preserves original amount precision in the single committed receipt', async () => {
    const order = form();
    order.set('order_amount', ' 00120.50 ');
    const result = await saveMaterialDelivery(project, order);
    expect(result.saved).toBe(true);
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mutations()).toHaveLength(1);
    expect(mutations()[0]![1].p_values.order_amount).toBe(' 00120.50 ');
    expect(mutations()[0]![1].p_target).toEqual(current);
  });

  it('reports a confirmed database refusal', async () => {
    mock.rpc.mockResolvedValueOnce({ data: source(), error: null });
    mock.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'Material-order permission required' },
    });
    expect(await saveMaterialDelivery(project, form())).toEqual({
      saved: false,
      message: 'Material-order permission required',
    });
    expect(mutations()).toHaveLength(1);
  });

  it('holds an unknown gateway error without retrying', async () => {
    mock.rpc.mockResolvedValueOnce({ data: source(), error: null });
    mock.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST000', message: 'Connection lost' },
    });
    const result = await saveMaterialDelivery(project, form());
    expect(result.saved).toBe(false);
    expect(result.message).toContain('outcome could not be confirmed');
    expect(mutations()).toHaveLength(1);
  });

  it('requires amount and permission acknowledgments', async () => {
    current = { ...current, status: 'ordered', source: 'outside' };
    const amount = form();
    amount.set('order_amount', '120.50');
    const permission = new FormData();
    permission.set('user_id', project);
    permission.set('allowed', 'false');
    mock.rpc.mockResolvedValueOnce({ data: source(), error: null });
    mock.rpc.mockResolvedValueOnce({ data: null, error: null });
    mock.rpc.mockResolvedValueOnce({ data: { saved: false }, error: null });
    for (const result of [
      await saveMaterialOrderAmount(project, amount),
      await saveMaterialOrderPermission(project, permission),
    ]) {
      expect(result.saved).toBe(false);
      expect(result.message).toContain('outcome could not be confirmed');
    }
    expect(mutations()).toHaveLength(2);
    expect(mock.revalidate).not.toHaveBeenCalled();
    expect(await saveMaterialOrderAmount(project, amount)).toMatchObject({
      saved: true,
    });
    expect(
      await saveMaterialOrderPermission(project, permission),
    ).toMatchObject({ saved: true });
  });
  it('rejects a file supplied as raw reference text', async () => {
    const data = form();
    data.set('reference', new File(['123'], 'order.txt'));
    expect(await saveMaterialDelivery(project, data)).toMatchObject({
      saved: false,
    });
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
