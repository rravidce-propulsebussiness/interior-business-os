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
  submitOperationStructure,
  lookupOperationStructure,
} from './operation-structure-actions';
import { OPERATION_STRUCTURE_ACTIONS } from './operation-structure-types';
import {
  inputFor,
  receiptFor,
  org,
  project,
  submissionId,
  created,
} from '../../../lib/mobile-operation-structure-fixtures';
const databaseReceipt = (command = inputFor('save_project_tasks')) => {
  const r = receiptFor(command);
  return {
    organization_id: org,
    project_id: project,
    submission_id: submissionId,
    operation: r.operation,
    target: r.target,
    values: r.values,
    result: r.result,
  };
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue({ organizationId: org });
  mocks.rpc.mockImplementation(async (name: string) => ({
    error: null,
    data: name.endsWith('_receipt_read') ? null : databaseReceipt(),
  }));
});
describe('retained structure canonical action boundary', () => {
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'binds %s to exact authenticated company project source and raw values',
    async (operation) => {
      const c = inputFor(operation);
      mocks.rpc
        .mockResolvedValueOnce({ error: null, data: null })
        .mockResolvedValueOnce({ error: null, data: databaseReceipt(c) });
      expect(await submitOperationStructure(c, submissionId)).toMatchObject({
        ok: true,
        operation,
        submissionId,
        target: c.target,
        values: c.values,
      });
      const args = {
        p_org: org,
        p_project: project,
        p_operation: operation,
        p_target: c.target,
        p_values: c.values,
        p_submission: submissionId,
      };
      expect(mocks.rpc.mock.calls).toEqual([
        ['operation_structure_receipt_read', args],
        ['operation_structure_commit', args],
      ]);
      expect(mocks.authenticated).toHaveBeenCalledOnce();
      expect(mocks.active).toHaveBeenCalledOnce();
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    },
  );
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'recovers %s read-only without a writer or cache effects',
    async (operation) => {
      const c = inputFor(operation);
      mocks.rpc.mockResolvedValue({ error: null, data: databaseReceipt(c) });
      expect(await lookupOperationStructure(c, submissionId)).toMatchObject({
        ok: true,
        operation,
      });
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.rpc.mock.calls[0]![0]).toBe(
        'operation_structure_receipt_read',
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );
  it('looks up unfinished originals without submission-time normalization', async () => {
    const c = inputFor('save_project_milestones');
    if (c.operation !== 'save_project_milestones') throw Error();
    c.values.sequence = 'unfinished';
    c.values.planned_start = '2026-';
    expect(await lookupOperationStructure(c, submissionId)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![1].p_values).toEqual(c.values);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('checks existing proof before refusing an unknown malformed new submission', async () => {
    const c = inputFor('save_project_tasks');
    if (c.operation !== 'save_project_tasks') throw Error();
    c.values.weight = '-';
    expect(await submitOperationStructure(c, submissionId)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe(
      'operation_structure_receipt_read',
    );
  });
  it('refuses surplus context and missing company before any RPC', async () => {
    expect(
      await submitOperationStructure(
        { ...inputFor('save_project_tasks'), organizationId: org },
        submissionId,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(null);
    expect(
      await submitOperationStructure(
        inputFor('save_project_tasks'),
        submissionId,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(['42501', '40001', '08006'])(
    'does not fall through a %s original lookup failure',
    async (code) => {
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Original unavailable' },
      });
      expect(
        await submitOperationStructure(
          inputFor('save_project_tasks'),
          submissionId,
        ),
      ).toEqual({ ok: false, message: 'Original unavailable' });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('holds a lost canonical acknowledgment without a second writer', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockRejectedValueOnce(Error('Response lost'));
    expect(
      await submitOperationStructure(
        inputFor('save_project_tasks'),
        submissionId,
      ),
    ).toEqual({ ok: false, message: 'Response lost' });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it.each(['organization_id', 'project_id', 'submission_id'])(
    'rejects substituted receipt %s',
    async (field) => {
      mocks.rpc.mockResolvedValue({
        data: { ...databaseReceipt(), [field]: created },
        error: null,
      });
      expect(
        await lookupOperationStructure(
          inputFor('save_project_tasks'),
          submissionId,
        ),
      ).toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'rejects changed plan revision row and raw proof for %s',
    async (operation) => {
      const c = inputFor(operation),
        r = databaseReceipt(c);
      for (const changed of [
        { target: { ...r.target, context: org + ':' + 'b'.repeat(32) } },
        { values: { ...r.values, notes: 'Replaced' } },
        { result: { ...r.result, planVersion: r.result.planVersion + 1 } },
        {
          result: {
            ...r.result,
            revisionVersion: r.result.revisionVersion + 1,
          },
        },
        { result: { ...r.result, version: r.result.version + 1 } },
        {
          result: {
            ...r.result,
            record: { ...r.result.record, organization_id: created },
          },
        },
      ]) {
        mocks.rpc.mockResolvedValue({
          data: { ...r, ...changed },
          error: null,
        });
        expect(await lookupOperationStructure(c, submissionId)).toMatchObject({
          ok: false,
        });
      }
    },
  );
  it('keeps the canonical receipt confirmed when cache invalidation fails', async () => {
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(
      await submitOperationStructure(
        inputFor('save_project_tasks'),
        submissionId,
      ),
    ).toMatchObject({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
});
