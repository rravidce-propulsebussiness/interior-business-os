import { beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  authenticated: vi.fn(),
  active: vi.fn(),
  refresh: vi.fn(),
  member: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.refresh }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: async () => ({
    client: { rpc: mocks.rpc },
    authorization: {
      requireAuthenticatedUser: mocks.authenticated,
      requireOrganizationMembership: mocks.member,
    },
  }),
  activeOrganization: mocks.active,
}));
import {
  submitOperationAdmin,
  lookupOperationAdmin,
  loadOperationAdmin,
} from './operation-admin-actions';
import type {
  OperationAdminContext,
  OperationAdminCommand,
  OperationAdminReceipt,
} from './operation-admin-model';
const fixtures = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../android-app/hybrid/src/test/resources/operation-admin-shared-fixtures.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as {
  id: string;
  context: OperationAdminContext;
  command: OperationAdminCommand;
  receipt: OperationAdminReceipt;
}[];
beforeEach(() => {
  vi.resetAllMocks();
  const c = fixtures[0]!.context;
  mocks.authenticated.mockResolvedValue({ id: c.actorId });
  mocks.active.mockResolvedValue({
    userId: c.actorId,
    organizationId: c.organizationId,
    membershipId: 'member',
    membershipStatus: 'active',
    roles: [],
    grants: [],
    entitlements: [],
  });
  mocks.rpc.mockResolvedValue({ error: null, data: null });
});
describe('administration canonical server boundary', () => {
  it.each(fixtures)(
    'acknowledges only the exact canonical original $command.operation $command.target.version',
    async (f) => {
      mocks.rpc
        .mockResolvedValueOnce({ error: null, data: null })
        .mockResolvedValueOnce({ error: null, data: f.receipt });
      expect(await submitOperationAdmin(f.command, f.id)).toEqual(f.receipt);
      expect(mocks.rpc.mock.calls.map((c) => c[0])).toEqual([
        'operation_admin_receipt_read',
        'operation_admin_commit',
      ]);
      expect(mocks.rpc.mock.calls[1]![1]).toEqual({
        p_org: f.context.organizationId,
        p_action: f.command.operation,
        p_project: f.command.projectId,
        p_target: f.command.target,
        p_values: f.command.values,
        p_submission: f.id,
      });
    },
  );
  it('performs read-only recovery, holds missing/error outcomes, and preserves an exact receipt when refreshing fails', async () => {
    const f = fixtures[0]!;
    mocks.rpc.mockResolvedValue({ error: null, data: f.receipt });
    expect(await lookupOperationAdmin(f.command, f.id)).toEqual(f.receipt);
    expect(mocks.refresh).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ error: null, data: null });
    expect(await lookupOperationAdmin(f.command, f.id)).toMatchObject({
      ok: false,
    });
    mocks.rpc.mockResolvedValue({
      error: { message: 'Authority changed' },
      data: null,
    });
    expect(await submitOperationAdmin(f.command, f.id)).toMatchObject({
      ok: false,
    });
    expect(
      mocks.rpc.mock.calls.every(
        (c) => c[0] === 'operation_admin_receipt_read',
      ),
    ).toBe(true);
    mocks.rpc.mockResolvedValue({ error: null, data: f.receipt });
    mocks.refresh.mockImplementation(() => {
      throw Error('Cache failed');
    });
    expect(await submitOperationAdmin(f.command, f.id)).toEqual(f.receipt);
  });
  it('rejects a false field acknowledgment, another actor and an injected tenant before reporting success', async () => {
    const f = fixtures[0]!;
    for (const bad of [
      { ...f.receipt, actorId: f.context.organizationId },
      {
        ...f.receipt,
        result: {
          ...f.receipt.result,
          record: {
            ...f.receipt.result.record,
            active: !f.receipt.result.record.active,
          },
        },
      },
    ]) {
      mocks.rpc.mockResolvedValue({ error: null, data: bad });
      expect(await submitOperationAdmin(f.command, f.id)).toMatchObject({
        ok: false,
      });
    }
    mocks.rpc.mockClear();
    expect(
      await submitOperationAdmin(
        { ...f.command, organizationId: f.context.organizationId },
        f.id,
      ),
    ).toMatchObject({ ok: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('binds loaded context to current scope and rejects authority changes during the read', async () => {
    const f = fixtures[0]!,
      scope = {
        operation: f.command.operation,
        recordId: f.command.target.recordId,
        projectId: f.command.projectId,
      };
    mocks.rpc.mockResolvedValue({ error: null, data: f.context });
    expect(await loadOperationAdmin(scope)).toEqual(f.context);
    mocks.active
      .mockResolvedValueOnce({
        organizationId: f.context.organizationId,
        userId: f.context.actorId,
        grants: [],
        roles: [],
        entitlements: [],
      })
      .mockResolvedValueOnce({
        organizationId: f.context.organizationId,
        userId: f.context.actorId,
        grants: [],
        roles: [],
        entitlements: ['changed'],
      });
    await expect(loadOperationAdmin(scope)).rejects.toThrow(
      'authority changed',
    );
  });
});
