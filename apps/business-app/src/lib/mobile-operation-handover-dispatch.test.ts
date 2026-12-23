import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_HANDOVER_ACTIONS } from '../app/dashboard/operations/operation-handover-types';
import {
  inputFor,
  receiptFor,
  submissionId,
  handover,
} from './mobile-operation-handover-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-handover-actions', () => ({
  submitOperationHandover: mock.submit,
  lookupOperationHandover: mock.lookup,
}));
import { deliverOperationHandover } from '../app/api/mobile/editor/operation-handover';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
describe.each(OPERATION_HANDOVER_ACTIONS)(
  '%s immutable original transport',
  (operation) => {
    it('preserves every raw field, target plan version and original identity on canonical delivery', async () => {
      const input = inputFor(operation),
        before = structuredClone(input),
        receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationHandover(input, submissionId)).toEqual(
        receipt,
      );
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(input).toEqual(before);
      expect(mock.lookup).not.toHaveBeenCalled();
    });
    it('keeps absent or unavailable original receipts read-only', async () => {
      const input = inputFor(operation);
      expect(await deliverOperationHandover(input, submissionId, true)).toEqual(
        { ok: false, message: 'Original receipt absent.' },
      );
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      mock.lookup.mockRejectedValue(Error('Response lost'));
      expect(
        await deliverOperationHandover(input, submissionId, true),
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
    await deliverOperationHandover(
      inputFor('handover_save'),
      id as string,
      lookup as boolean,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('does not substitute another action, project, or incomplete plan target for a retained original', async () => {
  const original = inputFor('handover_create');
  for (const value of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: 'handover_create', input: original.values },
    },
    { ...original, operation: 'handover_approve' },
    { ...original, operation: 'plan_approve' },
    { ...original, projectId: 'bad' },
    { ...original, target: { ...original.target, handoverId: handover } },
    { ...original, target: { ...original.target, planVersion: undefined } },
    { ...original, target: { ...original.target, planVersion: 0 } },
    { ...original, receiptOnly: true },
  ]) {
    expect(await deliverOperationHandover(value, submissionId)).toMatchObject({
      ok: false,
    });
    expect(
      await deliverOperationHandover(value, submissionId, true),
    ).toMatchObject({ ok: false });
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('preserves unfinished evidence for lookup and lets stored receipt recovery precede current submission semantics', async () => {
  const input = inputFor('handover_approve');
  if (input.operation === 'handover_create') throw Error('fixture');
  input.values.results[0]!.result = ' unfinished ';
  input.values.warranty_end = '2026-';
  input.values.commercial_review = '';
  await deliverOperationHandover(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  await deliverOperationHandover(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(input, submissionId);
});
it('never infers successful approval or retries after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationHandover(inputFor('handover_approve'), submissionId),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
