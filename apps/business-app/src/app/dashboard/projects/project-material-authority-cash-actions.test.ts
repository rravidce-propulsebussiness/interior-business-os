import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  projectId,
  organizationId,
  materialId,
  submissionId,
  other,
  target as baseTarget,
} from './project-material-transition.test-fixtures';
import {
  newProjectMaterialCashForm,
  projectMaterialCashExpected,
} from './project-material-cash-schema';
import { newProjectMaterialOrderPermissionForm } from './project-material-order-permission-schema';
import type {
  ProjectMaterialCashForm,
  ProjectMaterialCashTarget,
} from './project-material-cash-types';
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
  submitProjectMaterialOrderPermission,
  lookupProjectMaterialOrderPermission,
  saveHostedProjectMaterialOrderPermission,
} from './[id]/site/material-order-permission-actions';
import {
  submitProjectMaterialCash,
  lookupProjectMaterialCash,
  saveHostedProjectMaterialCash,
} from './[id]/site/material-cash-actions';
import {
  parseProjectMaterialOrderPermissionContext,
  loadProjectMaterialOrderPermissionContext,
} from './project-material-order-permission-data';
import {
  parseProjectMaterialCashContext,
  coherentProjectMaterialCashSources,
  loadProjectMaterialCashContext,
} from './project-material-cash-data';
const permissionTarget = { context: baseTarget.context, version: 8 };
const permissionValues = () => ({ user_id: other, allowed: 'true' });
const cashTarget: ProjectMaterialCashTarget = {
  ...baseTarget,
  status: 'ordered',
  source: 'outside',
  reference: 'Supplier order 01',
  orderAmount: '222.22',
  deliveryDate: '2026-12-23',
  deliveryWindow: 'anytime',
};
const cashValues = (): ProjectMaterialCashForm => ({
  supplier: '  Supplier cash desk  ',
  amount: ' 00123.40 ',
  paid_date: '2026-12-23',
  reference: '  Homeowner voucher 01  ',
  note: '\u00a0Direct homeowner cash evidence\u00a0',
});
const permissionContext = () => ({
  organization_id: organizationId,
  project_id: projectId,
  complete: true,
  can_submit: true,
  source: {
    ...permissionTarget,
    submit: true,
    blockers: [],
    currentValues: newProjectMaterialOrderPermissionForm(),
  },
  members: [
    {
      userId: other,
      label: 'Engineer',
      role: 'site_engineer',
      canOrder: false,
    },
  ],
  reason: null,
});
const cashContext = () => ({
  organization_id: organizationId,
  project_id: projectId,
  complete: true,
  can_submit: true,
  sources: [
    {
      ...cashTarget,
      submit: true,
      blockers: [],
      currentValues: newProjectMaterialCashForm(),
    },
  ],
  policy: { today: '2026-12-23', maxDate: '2026-12-23' },
  reason: null,
});
const permissionReceipt = (key = submissionId) => ({
  organization_id: organizationId,
  project_id: projectId,
  submission_id: key,
  target: permissionTarget,
  values: permissionValues(),
  result: { userId: other, allowed: true },
});
const cashReceipt = (key = submissionId) => ({
  organization_id: organizationId,
  project_id: projectId,
  material_id: materialId,
  submission_id: key,
  target: cashTarget,
  values: cashValues(),
  result: projectMaterialCashExpected(cashValues()),
});
const cases = [
  {
    name: 'ordering permission',
    rpc: 'project_material_order_permission',
    operation: 'material_order_permission' as const,
    target: permissionTarget,
    values: permissionValues,
    command: () => ({
      operation: 'material_order_permission',
      projectId,
      target: permissionTarget,
      values: permissionValues(),
    }),
    context: permissionContext,
    receipt: permissionReceipt,
    submit: submitProjectMaterialOrderPermission,
    lookup: lookupProjectMaterialOrderPermission,
    hosted: () =>
      saveHostedProjectMaterialOrderPermission(projectId, permissionValues()),
  },
  {
    name: 'direct supplier cash',
    rpc: 'project_material_cash',
    operation: 'material_homeowner_cash' as const,
    target: cashTarget,
    values: cashValues,
    command: () => ({
      operation: 'material_homeowner_cash',
      projectId,
      target: cashTarget,
      values: cashValues(),
    }),
    context: cashContext,
    receipt: cashReceipt,
    submit: submitProjectMaterialCash,
    lookup: lookupProjectMaterialCash,
    hosted: () =>
      saveHostedProjectMaterialCash(projectId, materialId, cashValues()),
  },
];
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.auth },
  });
  mock.auth.mockResolvedValue({ id: other });
  mock.active.mockResolvedValue({ organizationId });
});
describe.each(cases)('$name canonical actions', (c) => {
  beforeEach(() => {
    mock.rpc.mockImplementation(async (name, args) => ({
      error: null,
      data: name.endsWith('_context')
        ? c.context()
        : name.endsWith('_receipt_read')
          ? null
          : c.receipt(args.p_submission),
    }));
  });
  it('sends exact raw values and reviewed source only after original receipt lookup', async () => {
    expect(await c.submit(c.command(), submissionId)).toMatchObject({
      ok: true,
      operation: c.operation,
      projectId,
      submissionId,
      target: c.target,
      values: c.values(),
    });
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      c.rpc + '_receipt_read',
      c.rpc + '_commit',
    ]);
    expect(mock.rpc.mock.calls[1]![1]).toEqual({
      p_org: organizationId,
      p_project: projectId,
      p_target: c.target,
      p_values: c.values(),
      p_submission: submissionId,
    });
  });
  it('unknown lookup is strictly read-only and never reserves or submits', async () => {
    expect(await c.lookup(c.command(), submissionId)).toMatchObject({
      ok: false,
      message: expect.stringContaining('remains held'),
    });
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      c.rpc + '_receipt_read',
    ]);
  });
  it('an exact accepted original bypasses changed current write sources', async () => {
    mock.rpc.mockResolvedValue({ error: null, data: c.receipt() });
    expect((await c.submit(c.command(), submissionId)).ok).toBe(true);
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      c.rpc + '_receipt_read',
    ]);
  });
  it('read transport failure does not become unknown then resend', async () => {
    mock.rpc.mockResolvedValue({
      error: { code: '503', message: 'Read unavailable' },
      data: null,
    });
    expect((await c.submit(c.command(), submissionId)).ok).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it.each(['organization_id', 'project_id', 'submission_id'])(
    'rejects mismatched %s before exposing success',
    async (field) => {
      mock.rpc.mockResolvedValue({
        error: null,
        data: { ...c.receipt(), [field]: materialId },
      });
      expect((await c.submit(c.command(), submissionId)).ok).toBe(false);
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.refresh).not.toHaveBeenCalled();
    },
  );
  it('rejects a changed target or raw field even when the result could look equal', async () => {
    for (const receipt of [
      {
        ...c.receipt(),
        target: { ...c.target, version: c.target.version + 1 },
      },
      { ...c.receipt(), values: { ...c.values(), extra: 'not original' } },
    ]) {
      mock.rpc.mockResolvedValue({ error: null, data: receipt });
      expect((await c.submit(c.command(), submissionId)).ok).toBe(false);
    }
    expect(mock.refresh).not.toHaveBeenCalled();
  });
  it('authenticated actor and active company are required before RPC access', async () => {
    mock.auth.mockRejectedValue(Error('Signed out'));
    expect((await c.submit(c.command(), submissionId)).ok).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
    mock.auth.mockResolvedValue({ id: other });
    mock.active.mockResolvedValue(null);
    expect((await c.hosted()).ok).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('hosted submit uses one current source and one atomic commit', async () => {
    expect((await c.hosted()).ok).toBe(true);
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      c.rpc + '_context',
      c.rpc + '_commit',
    ]);
    expect(mock.rpc.mock.calls[1]![1]).toMatchObject({
      p_target: c.target,
      p_values: c.values(),
    });
  });
  it('confirmed receipt survives independent cache refresh failure', async () => {
    mock.refresh.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect((await c.submit(c.command(), submissionId)).ok).toBe(true);
    expect((await c.hosted()).ok).toBe(true);
  });
  it('hosted uncertain dispatch keeps the outcome uncertain instead of inviting a replacement', async () => {
    mock.rpc.mockImplementation(async (name) =>
      name.endsWith('_context')
        ? { error: null, data: c.context() }
        : {
            error: { code: '503', message: 'Gateway response lost' },
            data: null,
          },
    );
    expect(await c.hosted()).toMatchObject({
      ok: false,
      message: expect.stringContaining('Refresh and review'),
    });
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
  it('a verified PostgreSQL refusal may report its canonical validation reason', async () => {
    mock.rpc.mockImplementation(async (name) =>
      name.endsWith('_context')
        ? { error: null, data: c.context() }
        : {
            error: { code: '22023', message: 'Reviewed value is invalid' },
            data: null,
          },
    );
    expect(await c.hosted()).toEqual({
      ok: false,
      message: 'Reviewed value is invalid',
    });
  });
});

describe('hosted authority and cash validation', () => {
  it('preserves unfinished inputs without sending them as accepted commands', async () => {
    expect(
      (
        await saveHostedProjectMaterialOrderPermission(projectId, {
          user_id: '',
          allowed: 'unfinished',
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await saveHostedProjectMaterialCash(projectId, materialId, {
          ...cashValues(),
          amount: '12.',
          paid_date: '2026-12-',
        })
      ).ok,
    ).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('current denied or stale team never falls back to the legacy permission writer', async () => {
    mock.rpc.mockResolvedValue({
      error: null,
      data: {
        ...permissionContext(),
        source: null,
        members: [],
        can_submit: false,
      },
    });
    expect(
      (
        await saveHostedProjectMaterialOrderPermission(
          projectId,
          permissionValues(),
        )
      ).ok,
    ).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('current India policy blocks future cash while receipt lookup ignores a later policy refresh', async () => {
    mock.rpc.mockResolvedValue({ error: null, data: cashContext() });
    expect(
      (
        await saveHostedProjectMaterialCash(projectId, materialId, {
          ...cashValues(),
          paid_date: '2026-12-24',
        })
      ).ok,
    ).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    mock.rpc.mockResolvedValue({ error: null, data: cashReceipt() });
    expect(
      (await lookupProjectMaterialCash(cases[1]!.command(), submissionId)).ok,
    ).toBe(true);
  });
});

describe('complete scoped procurement contexts', () => {
  it('represents a complete current write denial without hiding receipt recovery scope', () => {
    expect(
      parseProjectMaterialOrderPermissionContext(
        {
          ...permissionContext(),
          can_submit: false,
          source: null,
          members: [],
        },
        organizationId,
        projectId,
      ),
    ).toMatchObject({
      access: { complete: true, submit: false },
      source: null,
      members: [],
    });
    expect(
      parseProjectMaterialCashContext(
        { ...cashContext(), can_submit: false, sources: [] },
        organizationId,
        projectId,
      ),
    ).toMatchObject({
      access: { complete: true, submit: false },
      sources: [],
      policy: cashContext().policy,
    });
  });
  it.each(['company', 'project', 'duplicate', 'partial', 'denied-source'])(
    'rejects %s ordering authority projection',
    (kind) => {
      const data = permissionContext();
      if (kind === 'company') data.organization_id = other;
      if (kind === 'project') data.project_id = other;
      if (kind === 'duplicate') data.members.push(data.members[0]!);
      if (kind === 'partial') data.complete = false;
      if (kind === 'denied-source') data.can_submit = false;
      expect(() =>
        parseProjectMaterialOrderPermissionContext(
          data,
          organizationId,
          projectId,
        ),
      ).toThrow();
    },
  );
  it.each([
    'company',
    'project',
    'duplicate',
    'partial',
    'denied-source',
    'future-policy',
  ])('rejects %s cash projection', (kind) => {
    const data = cashContext();
    if (kind === 'company') data.organization_id = other;
    if (kind === 'project') data.project_id = other;
    if (kind === 'duplicate') data.sources.push(data.sources[0]!);
    if (kind === 'partial') data.complete = false;
    if (kind === 'denied-source') data.can_submit = false;
    if (kind === 'future-policy') data.policy.maxDate = '2026-12-24';
    expect(() =>
      parseProjectMaterialCashContext(data, organizationId, projectId),
    ).toThrow();
  });
  it('a denied read is incomplete and never becomes an editable empty snapshot', async () => {
    mock.rpc.mockResolvedValue({
      error: { code: '42501', message: 'Denied' },
      data: null,
    });
    expect(
      await loadProjectMaterialOrderPermissionContext(
        organizationId,
        projectId,
      ),
    ).toMatchObject({
      access: { complete: false, submit: false },
      source: null,
      members: [],
    });
    expect(
      await loadProjectMaterialCashContext(organizationId, projectId),
    ).toMatchObject({
      access: { complete: false, submit: false },
      sources: [],
      policy: null,
    });
  });
  it.each([
    'homeowner_paid_amount',
    'order_amount',
    'received_quantity',
    'expected_delivery_date',
    'expected_delivery_window',
    'decision_note',
    'marketplace_order_id',
    'marketplace_status',
    'quantity',
  ])('fails coherence when visible %s changed', (field) => {
    const context = parseProjectMaterialCashContext(
      cashContext(),
      organizationId,
      projectId,
    );
    const row = {
      id: materialId,
      project_id: projectId,
      item: cashTarget.item,
      quantity: 12.345,
      unit: cashTarget.unit,
      status: cashTarget.status,
      source: cashTarget.source,
      vendor_reference: cashTarget.reference,
      homeowner_paid_amount: null,
      order_amount: 222.22,
      received_quantity: null,
      expected_delivery_date: cashTarget.deliveryDate,
      expected_delivery_window: cashTarget.deliveryWindow,
      decision_note: null,
      marketplace_order_id: null,
      marketplace_status: null,
    };
    expect(
      coherentProjectMaterialCashSources(projectId, [row], context),
    ).toEqual(context.sources);
    expect(() =>
      coherentProjectMaterialCashSources(
        projectId,
        [{ ...row, [field]: field === 'quantity' ? 12.346 : 'changed' }],
        context,
      ),
    ).toThrow();
  });
});

it('authenticates exact old cash lookup below a corrected Unicode minimum without mutation', async () => {
  const c = {
    operation: 'material_homeowner_cash',
    projectId,
    target: cashTarget,
    values: { ...cashValues(), supplier: '😀' },
  };
  expect((await submitProjectMaterialCash(c, submissionId)).ok).toBe(false);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockResolvedValue({ data: null, error: null });
  expect((await lookupProjectMaterialCash(c, submissionId)).ok).toBe(false);
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'project_material_cash_receipt_read',
    {
      p_org: organizationId,
      p_project: projectId,
      p_target: c.target,
      p_values: c.values,
      p_submission: submissionId,
    },
  );
});
