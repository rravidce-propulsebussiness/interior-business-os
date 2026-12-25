import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  authenticated: vi.fn(),
  active: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.refresh }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: async () => ({
    client: { rpc: mocks.rpc },
    authorization: { requireAuthenticatedUser: mocks.authenticated },
  }),
  activeOrganization: mocks.active,
}));
import {
  submitOperationPlan,
  lookupOperationPlan,
} from './operation-plan-actions';
import {
  planCommand,
  planDatabaseReceipt,
  planOrg,
  planProject,
  planSubmission,
  planNewId,
} from './operation-plan.test-fixtures';
import { OPERATION_PLAN_ACTIONS } from './operation-plan-types';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue({ organizationId: planOrg });
  mocks.rpc.mockImplementation(async (name: string) => ({
    error: null,
    data: name.endsWith('_receipt_read') ? null : planDatabaseReceipt(),
  }));
});
describe('retained execution plan server boundary', () => {
  it.each(OPERATION_PLAN_ACTIONS)(
    'pins %s to one authenticated company and exact source/raw values',
    async (operation) => {
      const c = planCommand(operation);
      mocks.rpc
        .mockResolvedValueOnce({ error: null, data: null })
        .mockResolvedValueOnce({ error: null, data: planDatabaseReceipt(c) });
      expect(await submitOperationPlan(c, planSubmission)).toMatchObject({
        ok: true,
        operation,
        target: c.target,
        values: c.values,
        submissionId: planSubmission,
      });
      const args = {
        p_org: planOrg,
        p_project: planProject,
        p_operation: operation,
        p_target: c.target,
        p_values: c.values,
        p_submission: planSubmission,
      };
      expect(mocks.rpc.mock.calls).toEqual([
        ['operation_plan_receipt_read', args],
        ['operation_plan_commit', args],
      ]);
      expect(mocks.authenticated).toHaveBeenCalledOnce();
      expect(mocks.active).toHaveBeenCalledOnce();
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    },
  );
  it('uses receipt-only recovery for unfinished originals without writes or cache effects', async () => {
    const c = planCommand('plan_create');
    if (c.operation !== 'plan_create') throw Error();
    c.values.planned_start = '2026-';
    expect(await lookupOperationPlan(c, planSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_plan_receipt_read');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('checks the stored original before current semantic eligibility and preserves its exact raw values', async () => {
    const c = planCommand('plan_create');
    if (c.operation !== 'plan_create') throw Error();
    c.values.planned_start = 'old raw evidence';
    mocks.rpc.mockResolvedValue({ error: null, data: planDatabaseReceipt(c) });
    expect(await submitOperationPlan(c, planSubmission)).toMatchObject({
      ok: true,
      values: c.values,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('holds invalid new status reasons after unknown receipt lookup without reserving a command', async () => {
    const c = planCommand('plan_status');
    if (c.operation !== 'plan_status') throw Error();
    c.values = { status: 'punch_list', reason: '\u00a0' };
    expect(await submitOperationPlan(c, planSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('rejects surplus identities before authentication and requires an active company', async () => {
    expect(
      await submitOperationPlan(
        { ...planCommand('plan_approve'), values: { id: planNewId } },
        planSubmission,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(null);
    expect(
      await submitOperationPlan(planCommand(), planSubmission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(['42501', '40001', '08006'])(
    'holds original lookup failure %s without falling through to mutation',
    async (code) => {
      mocks.rpc.mockResolvedValue({
        error: { code, message: 'Original unavailable' },
        data: null,
      });
      expect(await submitOperationPlan(planCommand(), planSubmission)).toEqual({
        ok: false,
        message: 'Original unavailable',
      });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('never repeats a canonical mutation when its response is lost', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockRejectedValueOnce(Error('Response lost'));
    expect(await submitOperationPlan(planCommand(), planSubmission)).toEqual({
      ok: false,
      message: 'Response lost',
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it.each(['organization_id', 'project_id', 'submission_id'])(
    'rejects substituted receipt %s',
    async (field) => {
      mocks.rpc.mockResolvedValue({
        data: { ...planDatabaseReceipt(), [field]: planNewId },
        error: null,
      });
      expect(
        await lookupOperationPlan(planCommand(), planSubmission),
      ).toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('rejects changed original raw notes targets and incorrect independent plan/revision effects', async () => {
    const c = planCommand('plan_revise'),
      r = planDatabaseReceipt(c);
    for (const change of [
      { operation: 'plan_refresh' },
      { target: { ...c.target, planVersion: c.target.planVersion + 1 } },
      { values: { notes: 'Exact revision notes' } },
      { result: { ...r.result, planVersion: c.target.planVersion } },
      { result: { ...r.result, revisionVersion: 2 } },
    ]) {
      mocks.rpc.mockResolvedValue({ data: { ...r, ...change }, error: null });
      expect(await lookupOperationPlan(c, planSubmission)).toMatchObject({
        ok: false,
      });
    }
    expect(
      mocks.rpc.mock.calls.every(
        ([name]) => name === 'operation_plan_receipt_read',
      ),
    ).toBe(true);
  });
  it('returns exact approval proof even if later cache invalidation fails', async () => {
    const c = planCommand('plan_approve');
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockResolvedValueOnce({ error: null, data: planDatabaseReceipt(c) });
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(await submitOperationPlan(c, planSubmission)).toMatchObject({
      ok: true,
      result: {
        version: 4,
        planVersion: 7,
        status: 'approved',
        planStatus: 'planning',
        supersededRevision: { version: 4, status: 'superseded' },
      },
    });
  });
});
