import { beforeEach, expect, it, vi } from 'vitest';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
  type OperationStockAction,
} from '../app/dashboard/operations/operation-stock-types';
import {
  stockIds,
  stockPreparation,
} from '../app/dashboard/operations/operation-stock.test-fixtures';
import { operationStockCanonicalInput } from '../app/dashboard/operations/operation-stock-command';
const calls = vi.hoisted(() => ({
  writer: vi.fn(),
  services: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: calls.revalidate }));
vi.mock('../app/dashboard/crm/actions', () => ({ saveCrm: calls.writer }));
vi.mock('../app/dashboard/commercial/actions', () => ({
  saveCommercial: calls.writer,
}));
vi.mock('../app/dashboard/catalog/actions', () => ({
  saveCatalog: calls.writer,
}));
vi.mock('../app/dashboard/operations/actions', () => ({
  operationCommand: calls.writer,
}));
vi.mock('../app/dashboard/operations/service', () => ({
  operationsServices: calls.services,
}));
vi.mock('../app/dashboard/finance/payment-proof-actions', () => ({
  reviewClientPaymentProof: calls.writer,
}));
import { deliverRecord } from '../app/api/mobile/editor/review';
import { parseOperationCommand } from '@business-os/core/operations-command';
import { deliverMobileCommand } from './mobile-commands';
const input = (
  action: OperationStockAction,
  projectId: string | null = stockIds.project,
) =>
  operationStockCanonicalInput(
    stockPreparation(action, projectId).command,
    stockIds.submission,
  );
beforeEach(() => vi.resetAllMocks());
it.each(OPERATION_STOCK_ACTIONS)(
  'retains a valid existing %s command without generic replay',
  async (action) => {
    const original = {
        section: 'operations',
        values: { action, input: input(action) },
      },
      before = structuredClone(original);
    expect(parseOperationCommand(original.values).action).toBe(action);
    expect(await deliverRecord(original, stockIds.organization)).toMatchObject({
      ok: false,
    });
    const fields = { payload: JSON.stringify(original.values) };
    expect(
      await deliverMobileCommand(
        'cmd_op_' + action,
        stockIds.preparation,
        fields,
      ),
    ).toBe(false);
    expect(original).toEqual(before);
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
    expect(calls.revalidate).not.toHaveBeenCalled();
  },
);
it.each(OPERATION_STOCK_COMPANY_ACTIONS)(
  'does not invent a project or deliver a company %s original',
  async (action) => {
    const original = {
        section: 'operations',
        values: { action, input: input(action, null) },
      },
      before = structuredClone(original);
    // The historical generic reversal form required a project even though the canonical stock writer allows company scope. Its rejected original still stays held.
    if (action === 'stock_reversal')
      expect(() => parseOperationCommand(original.values)).toThrow();
    else expect(parseOperationCommand(original.values).action).toBe(action);
    expect(await deliverRecord(original, stockIds.organization)).toMatchObject({
      ok: false,
    });
    expect(original.values.input).not.toHaveProperty('project_id');
    expect(original).toEqual(before);
    expect(calls.writer).not.toHaveBeenCalled();
  },
);
it.each(['operations', 'operation_create', 'operation_stock'])(
  'holds conflicting stock aliases in %s',
  async (section) => {
    for (const action of OPERATION_STOCK_ACTIONS)
      for (const known of ['action', 'operation']) {
        const original = {
            section,
            values: {
              action: 'stock_reserve',
              operation: 'unknown',
              [known]: action,
              input: input(action),
            },
          },
          before = structuredClone(original);
        expect(
          await deliverRecord(original, stockIds.organization),
        ).toMatchObject({ ok: false });
        expect(original).toEqual(before);
      }
    expect(calls.writer).not.toHaveBeenCalled();
    expect(calls.services).not.toHaveBeenCalled();
  },
);
it('preserves unrelated authenticated stock reserve commands', async () => {
  calls.writer.mockResolvedValue({ id: stockIds.project, message: 'Saved.' });
  const values = {
    action: 'stock_reserve',
    input: { project_id: stockIds.project },
  };
  expect(
    await deliverRecord(
      { section: 'operations', values },
      stockIds.organization,
    ),
  ).toEqual({ ok: true, message: 'Saved.' });
  expect(calls.writer).toHaveBeenCalledExactlyOnceWith(values);
});
