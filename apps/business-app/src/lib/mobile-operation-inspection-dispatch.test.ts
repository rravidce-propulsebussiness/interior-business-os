import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_INSPECTION_ACTIONS } from '../app/dashboard/operations/operation-inspection-types';
import {
  inputFor,
  receiptFor,
  submissionId,
  inspection,
} from './mobile-operation-inspection-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-inspection-actions', () => ({
  submitOperationInspection: mock.submit,
  lookupOperationInspection: mock.lookup,
}));
import { deliverOperationInspection } from '../app/api/mobile/editor/operation-inspection';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
describe.each(OPERATION_INSPECTION_ACTIONS)(
  '%s immutable original transport',
  (operation) => {
    it('preserves every raw field, selected reference authority and original identity on canonical delivery', async () => {
      const input = inputFor(operation),
        before = structuredClone(input),
        receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationInspection(input, submissionId)).toEqual(
        receipt,
      );
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(input).toEqual(before);
      expect(mock.lookup).not.toHaveBeenCalled();
    });
    it('keeps absent or unavailable original receipts read-only', async () => {
      const input = inputFor(operation);
      expect(
        await deliverOperationInspection(input, submissionId, true),
      ).toEqual({ ok: false, message: 'Original receipt absent.' });
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      mock.lookup.mockRejectedValue(Error('Response lost'));
      expect(
        await deliverOperationInspection(input, submissionId, true),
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
    await deliverOperationInspection(
      inputFor('inspection_save'),
      id as string,
      lookup as boolean,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('does not substitute another action, project, or incomplete inspection target for a retained original', async () => {
  const original = inputFor('inspection_create');
  for (const value of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: 'inspection_create', input: original.values },
    },
    { ...original, operation: 'inspection_approve' },
    { ...original, operation: 'plan_approve' },
    { ...original, projectId: 'bad' },
    { ...original, target: { ...original.target, inspectionId: inspection } },
    { ...original, target: { ...original.target, selection: undefined } },
    { ...original, target: { ...original.target, version: 1 } },
    { ...original, receiptOnly: true },
  ]) {
    expect(await deliverOperationInspection(value, submissionId)).toMatchObject(
      {
        ok: false,
      },
    );
    expect(
      await deliverOperationInspection(value, submissionId, true),
    ).toMatchObject({ ok: false });
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('preserves unfinished evidence for lookup and lets stored receipt recovery precede current submission semantics', async () => {
  const input = inputFor('inspection_approve');
  if (input.operation === 'inspection_create') throw Error('fixture');
  input.values.results[0]!.result = ' unfinished ';
  input.values.notes = '  Unfinished evidence remains exact  ';
  if ('status' in input.values) input.values.status = ' undecided ';
  await deliverOperationInspection(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  await deliverOperationInspection(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(input, submissionId);
});
it('never infers successful approval or retries after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationInspection(
      inputFor('inspection_approve'),
      submissionId,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
