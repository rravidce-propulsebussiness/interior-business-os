import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_STOCK_ACTIONS } from '../app/dashboard/operations/operation-stock-types';
import {
  inputFor,
  receiptFor,
  submissionId,
  stock,
} from './mobile-operation-stock-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-stock-actions', () => ({
  submitOperationStock: mock.submit,
  lookupOperationStock: mock.lookup,
}));
import { deliverOperationStock } from '../app/api/mobile/editor/operation-stock';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
describe.each(OPERATION_STOCK_ACTIONS)(
  '%s immutable original transport',
  (operation) => {
    it('preserves every raw field, selected reference authority and original identity on canonical delivery', async () => {
      const input = inputFor(operation),
        before = structuredClone(input),
        receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationStock(input, submissionId)).toEqual(receipt);
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(input).toEqual(before);
      expect(mock.lookup).not.toHaveBeenCalled();
    });
    it('keeps absent or unavailable original receipts read-only', async () => {
      const input = inputFor(operation);
      expect(await deliverOperationStock(input, submissionId, true)).toEqual({
        ok: false,
        message: 'Original receipt absent.',
      });
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      mock.lookup.mockRejectedValue(Error('Response lost'));
      expect(
        await deliverOperationStock(input, submissionId, true),
      ).toMatchObject({ ok: false });
      expect(mock.lookup).toHaveBeenCalledTimes(2);
      expect(mock.submit).not.toHaveBeenCalled();
    });
  },
);
it.each([
  ['bad', false],
  [submissionId, 'true'],
  [submissionId, null],
])('rejects malformed original transport identity %#', async (id, lookup) => {
  expect(
    await deliverOperationStock(
      inputFor('stock_count'),
      id as string,
      lookup as boolean,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('does not substitute another action, project, or incomplete stock target for a retained original', async () => {
  const original = inputFor('stock_transfer');
  for (const value of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: 'stock_transfer', input: original.values },
    },
    { ...original, operation: 'stock_reversal' },
    { ...original, operation: 'plan_approve' },
    { ...original, projectId: 'bad' },
    { ...original, target: { ...original.target, transactionId: stock } },
    { ...original, target: { ...original.target, selection: undefined } },
    { ...original, target: { ...original.target, version: 1 } },
    { ...original, receiptOnly: true },
  ]) {
    expect(await deliverOperationStock(value, submissionId)).toMatchObject({
      ok: false,
    });
    expect(
      await deliverOperationStock(value, submissionId, true),
    ).toMatchObject({ ok: false });
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('preserves unfinished raw originals for receipt lookup without trimming or inferring values', async () => {
  const input = inputFor('stock_count');
  input.values.reason = '  Exact original  ';
  if (!('physical_quantity' in input.values)) throw Error('fixture');
  input.values.physical_quantity = ' unfinished ';
  const before = structuredClone(input);
  await deliverOperationStock(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(before, submissionId);
  await deliverOperationStock(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
  expect(input).toEqual(before);
});
it('never infers successful approval or retries after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationStock(inputFor('stock_reversal'), submissionId),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
