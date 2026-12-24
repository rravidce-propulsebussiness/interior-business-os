import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  projectId,
  materialId,
  organizationId,
  submissionId,
  other,
  target,
  form,
  provider,
  receipt,
} from './project-material-transition.test-fixtures';
const mock = vi.hoisted(() => ({
  services: vi.fn(),
  auth: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.refresh }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  pageServices: mock.services,
  activeOrganization: mock.active,
}));
import {
  submitProjectMaterialTransition,
  lookupProjectMaterialTransition,
  saveHostedProjectMaterialTransition,
} from './[id]/site/material-transition-actions';
import {
  saveMaterialDelivery,
  saveMaterialOrderAmount,
} from './[id]/site/material-delivery-actions';
import { saveProjectSite } from './[id]/site/actions';
import {
  parseProjectMaterialTransitionContext,
  coherentProjectMaterialTransitionSources,
} from './project-material-transition-data';
const command = () => ({
  operation: 'material_transition',
  projectId,
  target,
  values: form(),
});
const dbContext = () => ({
  organization_id: organizationId,
  project_id: projectId,
  complete: true,
  can_submit: true,
  sources: provider().sources,
  policy: provider().policy,
  reason: null,
});
const dbReceipt = (key = submissionId) => ({
  organization_id: organizationId,
  project_id: projectId,
  material_id: materialId,
  submission_id: key,
  target,
  values: form(),
  result: receipt().result,
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.auth },
  });
  mock.auth.mockResolvedValue({ id: other });
  mock.active.mockResolvedValue({ organizationId });
  mock.rpc.mockImplementation(async (name, args) => ({
    error: null,
    data:
      name === 'project_material_transition_context'
        ? dbContext()
        : name === 'project_material_transition_receipt_read'
          ? null
          : dbReceipt(args.p_submission),
  }));
});
describe('atomic hosted and retained material actions', () => {
  it('sends original values unchanged through one transaction after exact receipt lookup', async () => {
    expect(
      await submitProjectMaterialTransition(command(), submissionId),
    ).toEqual(receipt());
    expect(mock.rpc.mock.calls.map((x) => x[0])).toEqual([
      'project_material_transition_receipt_read',
      'project_material_transition_commit',
    ]);
    expect(mock.rpc.mock.calls[1]![1]).toMatchObject({
      p_org: organizationId,
      p_target: target,
      p_values: form(),
      p_submission: submissionId,
    });
  });
  it('unknown original lookup never mutates', async () => {
    expect(
      (await lookupProjectMaterialTransition(command(), submissionId)).ok,
    ).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('an exact accepted receipt prevents another canonical mutation', async () => {
    mock.rpc.mockResolvedValue({ data: dbReceipt(), error: null });
    expect(
      await submitProjectMaterialTransition(command(), submissionId),
    ).toEqual(receipt());
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('refresh failure never changes an accepted transaction into saved false', async () => {
    mock.refresh.mockImplementation(() => {
      throw Error('cache down');
    });
    expect(
      (await submitProjectMaterialTransition(command(), submissionId)).ok,
    ).toBe(true);
    expect(
      (await saveHostedProjectMaterialTransition(projectId, materialId, form()))
        .ok,
    ).toBe(true);
  });
  it.each(['organization_id', 'project_id', 'material_id', 'submission_id'])(
    'rejects mismatched %s in canonical receipt',
    async (key) => {
      mock.rpc.mockResolvedValue({
        data: { ...dbReceipt(), [key]: other },
        error: null,
      });
      expect(
        (await submitProjectMaterialTransition(command(), submissionId)).ok,
      ).toBe(false);
      expect(mock.refresh).not.toHaveBeenCalled();
    },
  );
  it('does not turn a transport error into unknown-and-resend', async () => {
    mock.rpc.mockResolvedValue({
      data: null,
      error: { message: 'Read unavailable' },
    });
    expect(
      (await submitProjectMaterialTransition(command(), submissionId)).ok,
    ).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('validates optional details before hosted commit', async () => {
    expect(
      (
        await saveHostedProjectMaterialTransition(projectId, materialId, {
          ...form(),
          order_amount: 'bad amount',
        })
      ).ok,
    ).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('mounted delivery action uses only the atomic wrapper with untouched raw details', async () => {
    const fd = new FormData();
    fd.set('material_id', materialId);
    fd.set('action_type', 'place_outside_order');
    for (const [k, v] of Object.entries(form()))
      if (k !== 'action') fd.set(k, v);
    expect((await saveMaterialDelivery(projectId, fd)).saved).toBe(true);
    expect(mock.rpc.mock.calls.map((x) => x[0])).toEqual([
      'project_material_transition_context',
      'project_material_transition_commit',
    ]);
  });
  it('denied hosted current grant never falls back to the old two-step writer', async () => {
    mock.rpc.mockResolvedValue({
      data: { ...dbContext(), can_submit: false, sources: [] },
      error: null,
    });
    const fd = new FormData();
    fd.set('material_id', materialId);
    fd.set('order_amount', '100');
    expect((await saveMaterialOrderAmount(projectId, fd)).saved).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('material approval branch includes decision reason in the same transaction', async () => {
    const requested = { ...target, status: 'requested' as const };
    const values = {
      ...form(),
      action: 'approve',
      reference: '',
      delivery_date: '',
      delivery_window: '',
      order_amount: '',
      decision_note: '  Demand verified  ',
    };
    mock.rpc.mockImplementation(async (name, args) => ({
      error: null,
      data:
        name === 'project_material_transition_context'
          ? {
              ...dbContext(),
              sources: [
                {
                  ...provider().sources[0],
                  ...requested,
                  actions: ['approve', 'reject'],
                },
              ],
            }
          : {
              ...dbReceipt(args.p_submission),
              target: requested,
              values: args.p_values,
              result: {
                ...receipt().result,
                status: 'approved',
                source: 'undecided',
                reference: '',
                orderAmount: null,
                deliveryDate: null,
                deliveryWindow: null,
                decisionNote: 'Demand verified',
              },
            },
    }));
    const fd = new FormData();
    fd.set('id', materialId);
    fd.set('status', 'approved');
    fd.set('decision_note', values.decision_note);
    expect(
      (await saveProjectSite(projectId, 'material_update', fd)).saved,
    ).toBe(true);
    expect(mock.rpc.mock.calls.map((x) => x[0])).toEqual([
      'project_material_transition_context',
      'project_material_transition_commit',
    ]);
    expect(mock.rpc.mock.calls[1]![1].p_values.decision_note).toBe(
      values.decision_note,
    );
  });
  it('requires authenticated actor before any source or mutation', async () => {
    mock.auth.mockRejectedValue(Error('signed out'));
    expect(
      (await submitProjectMaterialTransition(command(), submissionId)).ok,
    ).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
describe('material context completeness and visible projection coherence', () => {
  it('keeps a complete denied read with policy for retained originals', () =>
    expect(
      parseProjectMaterialTransitionContext(
        { ...dbContext(), can_submit: false, sources: [] },
        organizationId,
        projectId,
      ),
    ).toMatchObject({
      access: { complete: true, submit: false },
      sources: [],
      policy: provider().policy,
    }));
  it.each(['duplicate', 'wrong-project', 'missing-policy', 'partial-write'])(
    'fails closed for %s context',
    (kind) => {
      const data = dbContext();
      if (kind === 'duplicate') data.sources.push(data.sources[0]!);
      if (kind === 'wrong-project') data.project_id = other;
      if (kind === 'missing-policy')
        (data as unknown as { policy: null }).policy = null;
      if (kind === 'partial-write') data.complete = false;
      expect(() =>
        parseProjectMaterialTransitionContext(data, organizationId, projectId),
      ).toThrow();
    },
  );
  it('rejects stale visible amount instead of masking partial concurrent projection', () => {
    const context = parseProjectMaterialTransitionContext(
      dbContext(),
      organizationId,
      projectId,
    );
    const visible = {
      id: materialId,
      item: target.item,
      quantity: 12.345,
      unit: target.unit,
      status: target.status,
      source: target.source,
      vendor_reference: target.reference,
      order_amount: null,
    };
    expect(
      coherentProjectMaterialTransitionSources(projectId, [visible], context),
    ).toEqual(context.sources);
    expect(() =>
      coherentProjectMaterialTransitionSources(
        projectId,
        [{ ...visible, order_amount: 12 }],
        context,
      ),
    ).toThrow();
  });
});

it('authenticates old material lookup with exact short Unicode values and never dispatches it', async () => {
  const c = command();
  c.values.reference = '😀😀';
  expect((await submitProjectMaterialTransition(c, submissionId)).ok).toBe(
    false,
  );
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockResolvedValue({ data: null, error: null });
  expect((await lookupProjectMaterialTransition(c, submissionId)).ok).toBe(
    false,
  );
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'project_material_transition_receipt_read',
    {
      p_org: organizationId,
      p_project: projectId,
      p_target: c.target,
      p_values: c.values,
      p_submission: submissionId,
    },
  );
});
