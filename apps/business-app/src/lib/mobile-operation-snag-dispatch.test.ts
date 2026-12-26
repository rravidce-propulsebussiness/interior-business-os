import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_SNAG_ACTIONS } from '../app/dashboard/operations/operation-snag-types';
import {
  inputFor,
  receiptFor,
  submissionId,
  snag,
} from './mobile-operation-snag-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-snag-actions', () => ({
  submitOperationSnag: mock.submit,
  lookupOperationSnag: mock.lookup,
}));
import { deliverOperationSnag } from '../app/api/mobile/editor/operation-snag';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
describe.each(OPERATION_SNAG_ACTIONS)(
  '%s immutable original transport',
  (operation) => {
    it('preserves every raw field, selected reference authority and original identity on canonical delivery', async () => {
      const input = inputFor(operation),
        before = structuredClone(input),
        receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationSnag(input, submissionId)).toEqual(receipt);
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(input).toEqual(before);
      expect(mock.lookup).not.toHaveBeenCalled();
    });
    it('keeps absent or unavailable original receipts read-only', async () => {
      const input = inputFor(operation);
      expect(await deliverOperationSnag(input, submissionId, true)).toEqual({
        ok: false,
        message: 'Original receipt absent.',
      });
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      mock.lookup.mockRejectedValue(Error('Response lost'));
      expect(
        await deliverOperationSnag(input, submissionId, true),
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
    await deliverOperationSnag(
      inputFor('snag_assign'),
      id as string,
      lookup as boolean,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('does not substitute another action, project, or incomplete snag target for a retained original', async () => {
  const original = inputFor('snag_create');
  for (const value of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: 'snag_create', input: original.values },
    },
    { ...original, operation: 'snag_verified' },
    { ...original, operation: 'plan_approve' },
    { ...original, projectId: 'bad' },
    { ...original, target: { ...original.target, snagId: snag } },
    { ...original, target: { ...original.target, selection: undefined } },
    { ...original, target: { ...original.target, version: 1 } },
    { ...original, receiptOnly: true },
  ]) {
    expect(await deliverOperationSnag(value, submissionId)).toMatchObject({
      ok: false,
    });
    expect(await deliverOperationSnag(value, submissionId, true)).toMatchObject(
      { ok: false },
    );
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('preserves unfinished evidence for lookup and lets stored receipt recovery precede current submission semantics', async () => {
  const input = inputFor('snag_verified');
  if (input.operation === 'snag_create') throw Error('fixture');
  if (input.operation !== 'snag_verified') throw Error('fixture');
  input.values.resolution = '  Unfinished evidence remains exact  ';
  input.values.verification = '';
  input.values.status = ' undecided ';
  await deliverOperationSnag(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  await deliverOperationSnag(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(input, submissionId);
});
it('never infers successful approval or retries after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationSnag(inputFor('snag_verified'), submissionId),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
