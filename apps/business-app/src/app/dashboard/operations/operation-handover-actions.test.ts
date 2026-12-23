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
  submitOperationHandover,
  lookupOperationHandover,
} from './operation-handover-actions';
import {
  handoverApproval,
  handoverCreate,
  handoverSave,
  handoverDatabaseReceipt,
  handoverOrg,
  handoverProject,
  handoverSubmission,
  handoverId,
} from './operation-handover.test-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue({ organizationId: handoverOrg });
  mocks.rpc.mockImplementation(async (name: string) => ({
    error: null,
    data: name.endsWith('_receipt_read') ? null : handoverDatabaseReceipt(),
  }));
});
describe('retained handover server boundary', () => {
  it('pins one authenticated company and preserves exact raw evidence in typed read and canonical commit calls', async () => {
    const c = handoverCreate();
    expect(await submitOperationHandover(c, handoverSubmission)).toMatchObject({
      ok: true,
      operation: c.operation,
      target: c.target,
      values: c.values,
      submissionId: handoverSubmission,
    });
    const args = {
      p_org: handoverOrg,
      p_project: handoverProject,
      p_operation: c.operation,
      p_target: c.target,
      p_values: c.values,
      p_submission: handoverSubmission,
    };
    expect(mocks.rpc.mock.calls).toEqual([
      ['operation_handover_receipt_read', args],
      ['operation_handover_commit', args],
    ]);
    expect(mocks.authenticated).toHaveBeenCalledOnce();
    expect(mocks.active).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });
  it('uses receipt-only recovery for unfinished originals without changing any business row or cache', async () => {
    const c = handoverSave();
    c.values.handover_date = '2026-';
    c.values.results = [];
    expect(await lookupOperationHandover(c, handoverSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_handover_receipt_read');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('recovers the stored original before applying current write eligibility or semantic validation', async () => {
    const c = handoverSave();
    c.values.handover_date = 'old retained raw value';
    mocks.rpc.mockResolvedValue({
      data: handoverDatabaseReceipt(c),
      error: null,
    });
    expect(await submitOperationHandover(c, handoverSubmission)).toMatchObject({
      ok: true,
      values: c.values,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
    vi.clearAllMocks();
    expect(await lookupOperationHandover(c, handoverSubmission)).toMatchObject({
      ok: true,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('holds invalid new drafts after an unknown original without attempting mutation', async () => {
    const c = handoverSave();
    c.values.results[0]!.result = 'unfinished';
    expect(await submitOperationHandover(c, handoverSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('rejects surplus identities before authentication and requires an active company', async () => {
    expect(
      await submitOperationHandover(
        { ...handoverCreate(), extra: true },
        handoverSubmission,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(null);
    expect(
      await submitOperationHandover(handoverCreate(), handoverSubmission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(['42501', '40001', '08006'])(
    'does not convert receipt lookup failure %s into a new write',
    async (code) => {
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Original could not be confirmed' },
      });
      expect(
        await submitOperationHandover(handoverCreate(), handoverSubmission),
      ).toEqual({ ok: false, message: 'Original could not be confirmed' });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('never repeats a canonical mutation when its response is lost', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockRejectedValueOnce(Error('Response lost'));
    expect(
      await submitOperationHandover(handoverCreate(), handoverSubmission),
    ).toEqual({ ok: false, message: 'Response lost' });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it.each(['organization_id', 'project_id', 'submission_id'])(
    'rejects substituted receipt %s',
    async (field) => {
      mocks.rpc.mockResolvedValue({
        data: { ...handoverDatabaseReceipt(), [field]: handoverId },
        error: null,
      });
      expect(
        await lookupOperationHandover(handoverCreate(), handoverSubmission),
      ).toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('holds mismatched original actions targets raw values and two-record outcomes', async () => {
    const c = handoverApproval(),
      r = handoverDatabaseReceipt(c);
    for (const change of [
      { operation: 'handover_save' },
      { target: { ...c.target, planVersion: c.target.planVersion + 1 } },
      {
        values: {
          ...c.values,
          commercial_review: c.values.commercial_review.trim(),
        },
      },
      { result: { ...r.result, planVersion: c.target.planVersion } },
      { result: { ...r.result, planStatus: 'punch_list' } },
    ]) {
      mocks.rpc.mockResolvedValue({ data: { ...r, ...change }, error: null });
      expect(
        await lookupOperationHandover(c, handoverSubmission),
      ).toMatchObject({ ok: false });
    }
    expect(
      mocks.rpc.mock.calls.every(
        ([name]) => name === 'operation_handover_receipt_read',
      ),
    ).toBe(true);
  });
  it('returns exact plan and handover proof even if cache invalidation later fails', async () => {
    const c = handoverApproval();
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: handoverDatabaseReceipt(c), error: null });
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(await submitOperationHandover(c, handoverSubmission)).toMatchObject({
      ok: true,
      values: c.values,
      result: {
        version: 4,
        planVersion: 6,
        status: 'approved',
        planStatus: 'handed_over',
      },
    });
  });
});
