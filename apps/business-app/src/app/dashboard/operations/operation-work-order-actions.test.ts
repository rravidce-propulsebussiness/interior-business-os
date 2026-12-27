import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  active: vi.fn(),
  user: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.refresh }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: async () => ({
    client: { rpc: mocks.rpc },
    authorization: { requireAuthenticatedUser: mocks.user },
  }),
  activeOrganization: mocks.active,
}));
import {
  lookupOperationWorkOrder,
  submitOperationWorkOrder,
} from './operation-work-order-actions';
import {
  woActor,
  woCommand,
  woDatabaseReceipt,
  woId,
  woOrg,
  woSubmission,
} from './operation-work-order.test-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue({ organizationId: woOrg });
  mocks.user.mockResolvedValue({ id: woActor });
  mocks.rpc.mockImplementation(async (name: string) => ({
    error: null,
    data: name.endsWith('receipt_read') ? null : woDatabaseReceipt(),
  }));
});
describe('work order canonical transport', () => {
  it('reads the exact original before committing, retaining raw fields and one idempotency identity', async () => {
    const c = woCommand();
    expect(await submitOperationWorkOrder(c, woSubmission)).toMatchObject({
      ok: true,
      values: c.values,
      target: c.target,
    });
    expect(mocks.rpc.mock.calls.map((c) => c[0])).toEqual([
      'operation_work_order_receipt_read',
      'operation_work_order_commit',
    ]);
    expect(mocks.rpc.mock.calls[0]![1]).toEqual(mocks.rpc.mock.calls[1]![1]);
    expect(mocks.rpc.mock.calls[1]![1].p_values).toEqual(c.values);
  });
  it('recovers a receipt through current read authority without requesting any write or current source', async () => {
    mocks.rpc.mockResolvedValue({ error: null, data: woDatabaseReceipt() });
    expect(
      await submitOperationWorkOrder(woCommand(), woSubmission),
    ).toMatchObject({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it('keeps a missing receipt read-only and holds unfinished submissions', async () => {
    const c = woCommand();
    c.values.quantity = '1.';
    expect(await lookupOperationWorkOrder(c, woSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc.mock.calls.map((c) => c[0])).toEqual([
      'operation_work_order_receipt_read',
    ]);
    mocks.rpc.mockClear();
    expect(await submitOperationWorkOrder(c, woSubmission)).toMatchObject({
      ok: false,
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it.each(['actor_id', 'organization_id', 'project_id', 'submission_id'])(
    'rejects a forged receipt %s',
    async (field) => {
      mocks.rpc.mockResolvedValue({
        error: null,
        data: { ...woDatabaseReceipt(), [field]: woId(90) },
      });
      expect(
        await lookupOperationWorkOrder(woCommand(), woSubmission),
      ).toMatchObject({ ok: false });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it('does not acknowledge a record created for another actor or organization', async () => {
    const r = woDatabaseReceipt();
    r.result.record.created_by = woId(90);
    mocks.rpc.mockResolvedValue({ error: null, data: r });
    expect(
      await lookupOperationWorkOrder(woCommand(), woSubmission),
    ).toMatchObject({ ok: false });
  });
  it('preserves success if cache invalidation fails after canonical acknowledgement', async () => {
    mocks.refresh.mockImplementation(() => {
      throw Error('cache offline');
    });
    expect(
      await submitOperationWorkOrder(woCommand(), woSubmission),
    ).toMatchObject({ ok: true });
  });
});
