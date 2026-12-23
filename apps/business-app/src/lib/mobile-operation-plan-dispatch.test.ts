import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_PLAN_ACTIONS } from '../app/dashboard/operations/operation-plan-types';
import {
  inputFor,
  receiptFor,
  submissionId,
  plan,
} from './mobile-operation-plan-fixtures';
const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-plan-actions', () => ({
  submitOperationPlan: mock.submit,
  lookupOperationPlan: mock.lookup,
}));
import { deliverOperationPlan } from '../app/api/mobile/editor/operation-plan';
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});
describe.each(OPERATION_PLAN_ACTIONS)(
  '%s immutable original transport',
  (operation) => {
    it('preserves every raw field, target plan version and original identity on canonical delivery', async () => {
      const input = inputFor(operation),
        before = structuredClone(input),
        receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationPlan(input, submissionId)).toEqual(receipt);
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(input).toEqual(before);
      expect(mock.lookup).not.toHaveBeenCalled();
    });
    it('keeps absent or unavailable original receipts read-only', async () => {
      const input = inputFor(operation);
      expect(await deliverOperationPlan(input, submissionId, true)).toEqual({
        ok: false,
        message: 'Original receipt absent.',
      });
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      mock.lookup.mockRejectedValue(Error('Response lost'));
      expect(
        await deliverOperationPlan(input, submissionId, true),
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
    await deliverOperationPlan(
      inputFor('plan_status'),
      id as string,
      lookup as boolean,
    ),
  ).toMatchObject({ ok: false });
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('does not substitute another action, project, or incomplete plan target for a retained original', async () => {
  const original = inputFor('plan_create');
  for (const value of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: 'plan_create', input: original.values },
    },
    { ...original, operation: 'plan_approve' },
    { ...original, operation: 'handover_approve' },
    { ...original, projectId: 'bad' },
    { ...original, target: { ...original.target, planId: plan } },
    { ...original, target: { ...original.target, planVersion: undefined } },
    { ...original, target: { ...original.target, planVersion: 1 } },
    { ...original, receiptOnly: true },
  ]) {
    expect(await deliverOperationPlan(value, submissionId)).toMatchObject({
      ok: false,
    });
    expect(await deliverOperationPlan(value, submissionId, true)).toMatchObject(
      { ok: false },
    );
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});
it('preserves unfinished evidence for lookup and lets stored receipt recovery precede current submission semantics', async () => {
  const input = inputFor('plan_create');
  if (input.operation !== 'plan_create') throw Error('fixture');
  input.values.manager_id = ' unfinished ';
  input.values.planned_end = '2026-';
  input.values.notes = '  exact unfinished original\n';
  await deliverOperationPlan(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  await deliverOperationPlan(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(input, submissionId);
});
it('never infers successful approval or retries after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationPlan(inputFor('plan_approve'), submissionId),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
