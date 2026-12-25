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
  submitOperationRequest,
  lookupOperationRequest,
} from './operation-request-actions';
import {
  requestCreate,
  requestApproval,
  requestDatabaseReceipt,
  requestOrg,
  requestProject,
  requestSubmission,
  requestId,
} from './operation-request.test-fixtures';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue({ organizationId: requestOrg });
  mocks.rpc.mockImplementation(async (name: string) => ({
    error: null,
    data: name.endsWith('_receipt_read') ? null : requestDatabaseReceipt(),
  }));
});
describe('material request server boundary', () => {
  it('uses one authenticated company and sends the exact original to typed receipt and commit RPCs', async () => {
    const c = requestCreate();
    expect(await submitOperationRequest(c, requestSubmission)).toMatchObject({
      ok: true,
      operation: c.operation,
      projectId: requestProject,
      target: c.target,
      values: c.values,
      submissionId: requestSubmission,
    });
    const args = {
      p_org: requestOrg,
      p_project: requestProject,
      p_operation: c.operation,
      p_target: c.target,
      p_values: c.values,
      p_submission: requestSubmission,
    };
    expect(mocks.rpc.mock.calls).toEqual([
      ['operation_request_receipt_read', args],
      ['operation_request_commit', args],
    ]);
    expect(mocks.authenticated).toHaveBeenCalledOnce();
    expect(mocks.active).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });
  it('read-only unknown lookup never mutates or refreshes caches, including unfinished raw originals', async () => {
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    c.values.reason = '';
    c.values.items = [];
    expect(await lookupOperationRequest(c, requestSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_request_receipt_read');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('recovers the immutable original before a new write without a source or write permission lookup', async () => {
    mocks.rpc.mockResolvedValue({
      data: requestDatabaseReceipt(),
      error: null,
    });
    expect(
      await submitOperationRequest(requestCreate(), requestSubmission),
    ).toMatchObject({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
    vi.clearAllMocks();
    expect(
      await lookupOperationRequest(requestCreate(), requestSubmission),
    ).toMatchObject({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('does not submit an invalid raw form after an unknown receipt', async () => {
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    c.values.items[0]!.quantity = '1e';
    expect(await submitOperationRequest(c, requestSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it('recovers stored original proof independently of current submission validation', async () => {
    const c = requestCreate();
    if (c.operation !== 'request_create') throw Error();
    c.values.reason = 'OK';
    mocks.rpc.mockResolvedValue({
      data: requestDatabaseReceipt(c),
      error: null,
    });
    expect(await submitOperationRequest(c, requestSubmission)).toMatchObject({
      ok: true,
      values: c.values,
    });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toBe('operation_request_receipt_read');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('rejects malformed identities before authentication or RPC and requires an active company', async () => {
    expect(
      await submitOperationRequest(
        { ...requestCreate(), extra: true },
        requestSubmission,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.authenticated).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.active.mockResolvedValue(null);
    expect(
      await submitOperationRequest(requestCreate(), requestSubmission),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(['42501', '40001', '08006'])(
    'does not turn lookup failure %s into a write attempt',
    async (code) => {
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Read could not be confirmed' },
      });
      expect(
        await submitOperationRequest(requestCreate(), requestSubmission),
      ).toEqual({ ok: false, message: 'Read could not be confirmed' });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('keeps a mutation with a lost response unconfirmed and never retries it', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockRejectedValueOnce(Error('Response lost'));
    expect(
      await submitOperationRequest(requestCreate(), requestSubmission),
    ).toEqual({ ok: false, message: 'Response lost' });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it.each(['organization_id', 'project_id', 'submission_id'])(
    'rejects a substituted receipt %s',
    async (field) => {
      mocks.rpc.mockResolvedValue({
        data: { ...requestDatabaseReceipt(), [field]: requestId },
        error: null,
      });
      expect(
        await lookupOperationRequest(requestCreate(), requestSubmission),
      ).toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledOnce();
    },
  );
  it('rejects a different original action source or raw evidence even when the row ID matches', async () => {
    for (const change of [
      { operation: 'request_cancel' },
      {
        target: {
          ...requestCreate().target,
          context: requestId + ':' + 'b'.repeat(32),
        },
      },
      { values: {} },
    ]) {
      mocks.rpc.mockResolvedValue({
        data: { ...requestDatabaseReceipt(), ...change },
        error: null,
      });
      expect(
        await lookupOperationRequest(requestCreate(), requestSubmission),
      ).toMatchObject({ ok: false });
    }
  });
  it('accepts exact approval receipts and preserves committed proof if cache refresh fails', async () => {
    const c = requestApproval();
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: requestDatabaseReceipt(c), error: null });
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(await submitOperationRequest(c, requestSubmission)).toMatchObject({
      ok: true,
      values: c.values,
      result: { status: 'approved', version: 3 },
    });
  });
});
