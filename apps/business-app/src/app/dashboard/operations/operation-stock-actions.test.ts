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
  lookupOperationStock,
  submitOperationStock,
} from './operation-stock-actions';
import {
  OPERATION_STOCK_ACTIONS,
  type OperationStockAction,
  type OperationStockReceipt,
} from './operation-stock-types';
import {
  stockIds as ids,
  stockPreparation,
  stockReceiptFor,
} from './operation-stock.test-fixtures';

function prepared(
  operation: OperationStockAction = 'stock_transfer',
  projectId: string | null = ids.project,
) {
  const p = stockPreparation(operation, projectId);
  const receipt = stockReceiptFor(p.command, p.source);
  const transport: {
    organization_id: string;
    actor_id: string;
    project_id: string | null;
    submission_id: string;
  } & Pick<
    OperationStockReceipt,
    'operation' | 'target' | 'values' | 'result'
  > = {
    organization_id: ids.organization,
    actor_id: ids.actor,
    project_id: projectId,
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
describe('retained stock canonical action boundary', () => {
  it.each(OPERATION_STOCK_ACTIONS)(
    'confirms %s for the exact authenticated actor company project source and raw original',
    async (operation) => {
      const p = prepared(operation);
      mocks.rpc
        .mockResolvedValueOnce({ error: null, data: null })
        .mockResolvedValueOnce({ error: null, data: p.transport });
      expect(await submitOperationStock(p.command, ids.submission)).toEqual(
        p.receipt,
      );
      const args = {
        p_org: ids.organization,
        p_project: ids.project,
        p_operation: operation,
        p_target: p.command.target,
        p_values: p.command.values,
        p_submission: ids.submission,
      };
      expect(mocks.rpc.mock.calls).toEqual([
        ['operation_stock_receipt_read', args],
        ['operation_stock_commit', args],
      ]);
      expect(mocks.authenticated).toHaveBeenCalledOnce();
      expect(mocks.active).toHaveBeenCalledOnce();
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    },
  );
  it.each(OPERATION_STOCK_ACTIONS)(
    'recovers %s through one read with no write or cache effect',
    async (operation) => {
      const p = prepared(operation);
      mocks.rpc.mockResolvedValue({ error: null, data: p.transport });
      expect(await lookupOperationStock(p.command, ids.submission)).toEqual(
        p.receipt,
      );
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_stock_receipt_read');
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );
  it('looks up bounded unfinished raw fields before refusing a new canonical write', async () => {
    const p = prepared();
    if (
      !('movement_date' in p.command.values) ||
      !('lot_id' in p.command.values)
    )
      throw Error('fixture');
    p.command.values.movement_date = '2026-';
    p.command.values.lot_id = '';
    expect(await lookupOperationStock(p.command, ids.submission)).toMatchObject(
      { ok: false },
    );
    expect(mocks.rpc.mock.calls[0]![1].p_values).toEqual(p.command.values);
    mocks.rpc.mockClear();
    expect(await submitOperationStock(p.command, ids.submission)).toMatchObject(
      { ok: false },
    );
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_stock_receipt_read');
  });
  it('rejects missing or extra identities before opening any service', async () => {
    const p = prepared();
    expect(
      await submitOperationStock(
        { ...p.command, organizationId: ids.organization },
        ids.submission,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(null);
    expect(await submitOperationStock(p.command, ids.submission)).toMatchObject(
      { ok: false },
    );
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
      expect(await submitOperationStock(p.command, ids.submission)).toEqual({
        ok: false,
        message: 'Original unavailable',
      });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('holds a lost write acknowledgment without sending a second canonical command', async () => {
    const p = prepared();
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockRejectedValueOnce(Error('Response lost'));
    expect(await submitOperationStock(p.command, ids.submission)).toEqual({
      ok: false,
      message: 'Response lost',
    });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      'operation_stock_receipt_read',
      'operation_stock_commit',
    ]);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('keeps a verified committed receipt if a later route refresh fails', async () => {
    const p = prepared('stock_transfer');
    mocks.rpc
      .mockResolvedValueOnce({ error: null, data: null })
      .mockResolvedValueOnce({ error: null, data: p.transport });
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache offline');
    });
    expect(await submitOperationStock(p.command, ids.submission)).toEqual(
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
    if (field === 'organization') payload.organization_id = ids.preparation;
    if (field === 'actor') payload.actor_id = ids.preparation;
    if (field === 'project') payload.project_id = ids.preparation;
    if (field === 'submission') payload.submission_id = ids.preparation;
    if (field === 'values') payload.values.reason += ' changed';
    if (field === 'target')
      payload.target.context = payload.target.context.replace(/.$/, 'f');
    if (field === 'rowActor')
      payload.result.record.created_by = ids.preparation;
    mocks.rpc.mockResolvedValue({
      error: null,
      data: field === 'surplus' ? { ...payload, laterSource: {} } : payload,
    });
    expect(await lookupOperationStock(p.command, ids.submission)).toMatchObject(
      { ok: false },
    );
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it.each([
    'nonce',
    'inputsText',
    'commitment',
    'document',
    'movement',
    'effects',
  ])(
    'awaits and catches asynchronous approval proof failure for %s',
    async (field) => {
      const p = prepared('stock_transfer');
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
      if (field === 'movement')
        payload.result.movements[0]!.quantity = '9.000000';
      if (field === 'effects') payload.result.effects.countRecorded = true;
      mocks.rpc.mockResolvedValue({ error: null, data: payload });
      await expect(
        lookupOperationStock(p.command, ids.submission),
      ).resolves.toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
});

it.each([
  'stock_transfer',
  'stock_adjustment',
  'stock_count',
  'stock_reversal',
] as const)(
  'preserves nullable company scope throughout %s delivery',
  async (operation) => {
    const p = prepared(operation, null),
      before = structuredClone(p.command);
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: p.transport, error: null });
    expect(await submitOperationStock(p.command, ids.submission)).toEqual(
      p.receipt,
    );
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_project)).toEqual([
      null,
      null,
    ]);
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith(
      '/dashboard/operations',
      'layout',
    );
    expect(p.command).toEqual(before);
  },
);
it('recovers a previously committed issue with an empty canonical receiver without inventing a value', async () => {
  const p = stockPreparation('stock_issue_to_site', ids.project, {
      received_by: '',
    }),
    receipt = stockReceiptFor(p.command, p.source);
  mocks.rpc.mockResolvedValue({
    error: null,
    data: {
      organization_id: ids.organization,
      actor_id: ids.actor,
      project_id: ids.project,
      submission_id: ids.submission,
      operation: p.command.operation,
      target: p.command.target,
      values: p.command.values,
      result: receipt.result,
    },
  });
  expect(await lookupOperationStock(p.command, ids.submission)).toEqual(
    receipt,
  );
  expect(mocks.rpc).toHaveBeenCalledOnce();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it.each(['stock_transfer', 'stock_count', 'stock_reversal'] as const)(
  'returns an already committed %s result before any new write or cache refresh',
  async (operation) => {
    const p = prepared(operation);
    mocks.rpc.mockResolvedValue({ error: null, data: p.transport });
    expect(await submitOperationStock(p.command, ids.submission)).toEqual(
      p.receipt,
    );
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_stock_receipt_read');
    expect(mocks.refresh).not.toHaveBeenCalled();
  },
);
