import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_REQUEST_ACTIONS } from '../app/dashboard/operations/operation-request-types';
import {
  inputFor,
  receiptFor,
  submissionId,
} from './mobile-operation-request-fixtures';

const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/operations/operation-request-actions', () => ({
  submitOperationRequest: mock.submit,
  lookupOperationRequest: mock.lookup,
}));
import { deliverOperationRequest } from '../app/api/mobile/editor/operation-request';

beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({ ok: false, message: 'Original held.' });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt absent.',
  });
});

describe.each(OPERATION_REQUEST_ACTIONS)(
  '%s original command transport',
  (operation) => {
    it('preserves raw fields and the original UUID across canonical delivery', async () => {
      const input = inputFor(operation);
      const before = structuredClone(input);
      const receipt = receiptFor(input);
      mock.submit.mockResolvedValue(receipt);
      expect(await deliverOperationRequest(input, submissionId)).toEqual(
        receipt,
      );
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(before, submissionId);
      expect(mock.lookup).not.toHaveBeenCalled();
      expect(input).toEqual(before);
    });

    it('looks up only the original receipt, including when delivery is unavailable', async () => {
      const input = inputFor(operation);
      expect(await deliverOperationRequest(input, submissionId, true)).toEqual({
        ok: false,
        message: 'Original receipt absent.',
      });
      expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
      expect(mock.submit).not.toHaveBeenCalled();
      mock.lookup.mockRejectedValue(Error('Lookup transport lost'));
      expect(
        await deliverOperationRequest(input, submissionId, true),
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
])(
  'rejects a malformed submission identity or receipt selector %#',
  async (id, lookup) => {
    expect(
      await deliverOperationRequest(
        inputFor('request_submit'),
        id as string,
        lookup as boolean,
      ),
    ).toMatchObject({ ok: false });
    expect(mock.submit).not.toHaveBeenCalled();
    expect(mock.lookup).not.toHaveBeenCalled();
  },
);

it('refuses a legacy creation envelope or mismatched action/source before either native outcome path', async () => {
  const original = inputFor('request_create');
  for (const input of [
    {
      section: 'operation_create',
      projectId: original.projectId,
      values: { action: 'request_create', input: original.values },
    },
    { ...original, operation: 'request_approve' },
    { ...original, operation: 'plan_approve' },
    { ...original, target: { ...original.target, version: 3 } },
    { ...original, receiptOnly: true },
    { ...original, values: { ...original.values, approved_quantity: '5' } },
  ]) {
    expect(await deliverOperationRequest(input, submissionId)).toMatchObject({
      ok: false,
    });
    expect(
      await deliverOperationRequest(input, submissionId, true),
    ).toMatchObject({ ok: false });
  }
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
});

it('leaves original raw evidence eligible for receipt lookup without applying current submission semantics', async () => {
  const input = inputFor('request_approve');
  if (input.operation !== 'request_approve') throw Error('fixture action');
  input.values.items[0]!.approved_quantity = ' unfinished ';
  await deliverOperationRequest(input, submissionId, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  expect(mock.submit).not.toHaveBeenCalled();
});

it('delegates repeated originals to the canonical wrapper so stored receipts precede current submission rules', async () => {
  const input = inputFor('request_reject');
  if (input.operation !== 'request_reject') throw Error('fixture action');
  input.values.reason = 'x';
  await deliverOperationRequest(input, submissionId);
  expect(mock.submit).toHaveBeenCalledExactlyOnceWith(input, submissionId);
  expect(mock.lookup).not.toHaveBeenCalled();
});

it('does not manufacture a successful outcome or retry after a lost canonical response', async () => {
  mock.submit.mockRejectedValue(Error('Response lost'));
  expect(
    await deliverOperationRequest(inputFor('request_create'), submissionId),
  ).toMatchObject({ ok: false });
  expect(mock.submit).toHaveBeenCalledOnce();
  expect(mock.lookup).not.toHaveBeenCalled();
});
