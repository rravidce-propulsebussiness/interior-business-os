import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_STRUCTURE_ACTIONS } from '../app/dashboard/operations/operation-structure-types';
import {
  inputFor,
  receiptFor,
  submissionId,
  created,
} from './mobile-operation-structure-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-structure-actions', () => ({
  submitOperationStructure: mock.submit,
  lookupOperationStructure: mock.lookup,
}));
import { deliverOperationStructure } from '../app/api/mobile/editor/operation-structure';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
describe.each(OPERATION_STRUCTURE_ACTIONS)(
  '%s immutable structure transport',
  (operation) => {
    it('preserves raw fields, target axes and the exact original identity on delivery', async () => {
      const input = inputFor(operation),
        before = structuredClone(input),
        receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationStructure(input, submissionId)).toEqual(
        receipt,
      );
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(input).toEqual(before);
      expect(mock.lookup).not.toHaveBeenCalled();
    });
    it('keeps absent and unavailable original receipts on a read-only path', async () => {
      const input = inputFor(operation);
      expect(
        await deliverOperationStructure(input, submissionId, true),
      ).toEqual({ ok: false, message: 'Original receipt absent.' });
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      mock.lookup.mockRejectedValue(Error('Response lost'));
      expect(
        await deliverOperationStructure(input, submissionId, true),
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
    await deliverOperationStructure(
      inputFor('dependency_remove'),
      id as string,
      lookup as boolean,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('rejects legacy evidence and ambiguous original targets without inventing local creation provenance', async () => {
  const original = inputFor('save_work_packages');
  for (const value of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: original.operation, input: original.values },
    },
    { ...original, operation: 'dependency_add' },
    { ...original, projectId: 'bad' },
    { ...original, target: { ...original.target, recordId: created } },
    { ...original, target: { ...original.target, planVersion: undefined } },
    { ...original, target: { ...original.target, revisionId: null } },
    { ...original, mode: 'creation' },
    { ...original, receiptOnly: true },
  ]) {
    expect(await deliverOperationStructure(value, submissionId)).toMatchObject({
      ok: false,
    });
    expect(
      await deliverOperationStructure(value, submissionId, true),
    ).toMatchObject({ ok: false });
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('preserves unfinished evidence so stored original recovery precedes current submission rules', async () => {
  const input = inputFor('save_project_milestones');
  if (input.operation !== 'save_project_milestones') throw Error('fixture');
  input.values.sequence = '1e';
  input.values.planned_end = '2026-';
  input.values.notes = '  exact unfinished original\n';
  await deliverOperationStructure(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  await deliverOperationStructure(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(input, submissionId);
});
it('never infers successful dependency creation or retries after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationStructure(inputFor('dependency_add'), submissionId),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
