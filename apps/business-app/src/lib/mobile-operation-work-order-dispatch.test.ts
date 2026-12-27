import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_WORK_ORDER_ACTIONS } from '../app/dashboard/operations/operation-work-order-types';
import {
  woCommand,
  woReceipt,
  woSubmission,
} from '../app/dashboard/operations/operation-work-order.test-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-work-order-actions', () => ({
  submitOperationWorkOrder: mock.submit,
  lookupOperationWorkOrder: mock.lookup,
}));
import { deliverOperationWorkOrder } from '../app/api/mobile/editor/operation-work-order';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Held original' });
  mock.lookup.mockResolvedValue({ ok: false, message: 'Receipt absent' });
});
describe.each(OPERATION_WORK_ORDER_ACTIONS)(
  '%s exact original transport',
  (operation) => {
    it('delivers the raw canonical envelope once and preserves its identity', async () => {
      const original = woCommand(operation),
        before = structuredClone(original),
        receipt = woReceipt(original);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationWorkOrder(original, woSubmission)).toEqual(
        receipt,
      );
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, woSubmission);
      expect(mock.lookup).not.toHaveBeenCalled();
      expect(original).toEqual(before);
    });
    it('keeps receipt-only recovery read-only after uncertain transport without a write fallback', async () => {
      const original = woCommand(operation);
      expect(
        await deliverOperationWorkOrder(original, woSubmission, true),
      ).toEqual({ ok: false, message: 'Receipt absent' });
      mock.lookup.mockRejectedValue(Error('Connection lost'));
      expect(
        await deliverOperationWorkOrder(original, woSubmission, true),
      ).toMatchObject({ ok: false });
      expect(mock.lookup).toHaveBeenNthCalledWith(1, original, woSubmission);
      expect(mock.lookup).toHaveBeenNthCalledWith(2, original, woSubmission);
      expect(mock.submit).not.toHaveBeenCalled();
    });
  },
);
it('rejects malformed identities, dispatch selectors and legacy payloads before either path', async () => {
  const original = woCommand();
  for (const [input, id, lookup] of [
    [original, 'bad', false],
    [original, woSubmission, 'true'],
    [original, woSubmission, null],
    [
      {
        section: 'operation_create',
        projectId: original.projectId,
        values: { action: original.operation, input: original.values },
      },
      woSubmission,
      false,
    ],
    [{ ...original, operation: 'work_order_issue' }, woSubmission, false],
    [
      { ...original, target: { ...original.target, version: 1.5 } },
      woSubmission,
      true,
    ],
    [{ ...original, receiptOnly: true }, woSubmission, false],
  ] as const)
    expect(
      await deliverOperationWorkOrder(input, id as string, lookup as boolean),
    ).toMatchObject({ ok: false });
  expect(mock.lookup).not.toHaveBeenCalled();
  expect(mock.submit).not.toHaveBeenCalled();
});
it('preserves incomplete original evidence for lookup without applying current submission semantics', async () => {
  const original = woCommand('work_order_measure');
  original.values.quantity = '1.';
  original.values.note = 'unfinished\ud83d';
  await deliverOperationWorkOrder(original, woSubmission, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(original, woSubmission);
  expect(mock.submit).not.toHaveBeenCalled();
});
it('does not infer success or automatically retry a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationWorkOrder(woCommand(), woSubmission),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
