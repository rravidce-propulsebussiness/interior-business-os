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
  lookupOperationInspection,
  submitOperationInspection,
} from './operation-inspection-actions';
import {
  OPERATION_INSPECTION_ACTIONS,
  type OperationInspectionAction,
  type OperationInspectionReceipt,
} from './operation-inspection-types';
import {
  inspectionIds as ids,
  inspectionPreparation,
  inspectionReceiptFor,
} from './operation-inspection.test-fixtures';

function prepared(operation: OperationInspectionAction = 'inspection_create') {
  const p = inspectionPreparation(operation);
  const receipt = inspectionReceiptFor(p.command, p.source);
  const transport: {
    organization_id: string;
    actor_id: string;
    project_id: string;
    submission_id: string;
  } & Pick<
    OperationInspectionReceipt,
    'operation' | 'target' | 'values' | 'result'
  > = {
    organization_id: ids.organization,
    actor_id: ids.actor,
    project_id: ids.project,
    submission_id: ids.submission,
    operation: receipt.operation,
    target: receipt.target,
    values: receipt.values,
    result: receipt.result,
  };
  return { ...p, receipt, transport };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticated.mockResolvedValue({ id: ids.actor });
  mocks.active.mockResolvedValue({ organizationId: ids.organization });
  mocks.rpc.mockResolvedValue({ error: null, data: null });
});
describe('retained inspection canonical action boundary', () => {
  it.each(OPERATION_INSPECTION_ACTIONS)(
    'confirms %s for the exact authenticated actor company project source and raw original',
    async (operation) => {
      const p = prepared(operation);
      mocks.rpc
        .mockResolvedValueOnce({ error: null, data: null })
        .mockResolvedValueOnce({ error: null, data: p.transport });
      expect(
        await submitOperationInspection(p.command, ids.submission),
      ).toEqual(p.receipt);
      const args = {
        p_org: ids.organization,
        p_project: ids.project,
        p_operation: operation,
        p_target: p.command.target,
        p_values: p.command.values,
        p_submission: ids.submission,
      };
      expect(mocks.rpc.mock.calls).toEqual([
        ['operation_inspection_receipt_read', args],
        ['operation_inspection_commit', args],
      ]);
      expect(mocks.authenticated).toHaveBeenCalledOnce();
      expect(mocks.active).toHaveBeenCalledOnce();
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    },
  );
  it.each(OPERATION_INSPECTION_ACTIONS)(
    'recovers %s through one read with no write or cache effect',
    async (operation) => {
      const p = prepared(operation);
      mocks.rpc.mockResolvedValue({ error: null, data: p.transport });
      expect(
        await lookupOperationInspection(p.command, ids.submission),
      ).toEqual(p.receipt);
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.rpc.mock.calls[0]![0]).toBe(
        'operation_inspection_receipt_read',
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );
  it('looks up bounded unfinished raw fields before refusing a new canonical write', async () => {
    const p = prepared();
    if (p.command.operation !== 'inspection_create') throw Error();
    p.command.values.inspection_date = '2026-';
    p.command.values.template_id = '';
    expect(
      await lookupOperationInspection(p.command, ids.submission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc.mock.calls[0]![1].p_values).toEqual(p.command.values);
    mocks.rpc.mockClear();
    expect(
      await submitOperationInspection(p.command, ids.submission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe(
      'operation_inspection_receipt_read',
    );
  });
  it('rejects missing or extra identities before opening any service', async () => {
    const p = prepared();
    expect(
      await submitOperationInspection(
        { ...p.command, organizationId: ids.organization },
        ids.submission,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(null);
    expect(
      await submitOperationInspection(p.command, ids.submission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(['42501', '40001', '08006'])(
    'holds an original lookup failure %s without falling through to a writer',
    async (code) => {
      const p = prepared();
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Original unavailable' },
      });
      expect(
        await submitOperationInspection(p.command, ids.submission),
      ).toEqual({ ok: false, message: 'Original unavailable' });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('holds a lost write acknowledgment without sending a second canonical command', async () => {
    const p = prepared();
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockRejectedValueOnce(Error('Response lost'));
    expect(await submitOperationInspection(p.command, ids.submission)).toEqual({
      ok: false,
      message: 'Response lost',
    });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      'operation_inspection_receipt_read',
      'operation_inspection_commit',
    ]);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('keeps a verified committed receipt if a later route refresh fails', async () => {
    const p = prepared('inspection_approve');
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockResolvedValueOnce({ error: null, data: p.transport });
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache offline');
    });
    expect(await submitOperationInspection(p.command, ids.submission)).toEqual(
      p.receipt,
    );
  });
  it.each([
    'organization',
    'actor',
    'project',
    'submission',
    'values',
    'target',
    'rowActor',
    'surplus',
  ])('holds a foreign or substituted %s acknowledgment', async (field) => {
    const p = prepared();
    const payload = structuredClone(p.transport);
    if (field === 'organization') payload.organization_id = ids.predecessor;
    if (field === 'actor') payload.actor_id = ids.predecessor;
    if (field === 'project') payload.project_id = ids.predecessor;
    if (field === 'submission') payload.submission_id = ids.predecessor;
    if (field === 'values') payload.values.notes += ' changed';
    if (field === 'target')
      payload.target.context = payload.target.context.replace(/.$/, 'f');
    if (field === 'rowActor')
      payload.result.record.created_by = ids.predecessor;
    mocks.rpc.mockResolvedValue({
      error: null,
      data: field === 'surplus' ? { ...payload, laterSource: {} } : payload,
    });
    expect(
      await lookupOperationInspection(p.command, ids.submission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it.each(['nonce', 'inputsText', 'commitment', 'document', 'approvedBy'])(
    'awaits and catches asynchronous approval proof failure for %s',
    async (field) => {
      const p = prepared('inspection_approve');
      const payload = structuredClone(p.transport);
      if (field === 'nonce')
        payload.result.documentWitness!.nonce = 'b'.repeat(64);
      if (field === 'inputsText')
        payload.result.documentWitness!.inputsText += ' ';
      if (field === 'commitment')
        payload.result.documentCommitment!.sha256 = '0'.repeat(64);
      if (field === 'document')
        payload.result.record.document_snapshot!.business.name +=
          ' substituted';
      if (field === 'approvedBy')
        payload.result.record.approved_by = ids.predecessor;
      mocks.rpc.mockResolvedValue({ error: null, data: payload });
      await expect(
        lookupOperationInspection(p.command, ids.submission),
      ).resolves.toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
});
