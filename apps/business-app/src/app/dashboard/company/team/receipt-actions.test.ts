import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  requireAuthenticatedUser: vi.fn(),
  activeOrganization: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.activeOrganization,
  serverServices: async () => ({
    client: { rpc: mocks.rpc },
    authorization: {
      requireAuthenticatedUser: mocks.requireAuthenticatedUser,
    },
  }),
}));

import { commitTeamAdmin, lookupTeamAdminReceipt } from './receipt-actions';

const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const actor = '11111111-1111-4111-8111-111111111111';
const membership = '22222222-2222-4222-8222-222222222222';
const role = '33333333-3333-4333-8333-333333333333';
const submission = '44444444-4444-4444-8444-444444444444';

describe('team administration idempotent receipts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: actor });
    mocks.activeOrganization.mockResolvedValue({ organizationId: org });
  });

  it('commits save_role and set_member_role using team_admin_commit', async () => {
    const roleReceipt = { action: 'save_role', id: role };
    mocks.rpc.mockResolvedValueOnce({ data: roleReceipt, error: null });
    const created = await commitTeamAdmin(
      {
        action: 'save_role',
        input: {
          key: 'site_coord',
          name: 'Site Coordinator',
          permissions: ['project.view'],
        },
      },
      submission,
    );
    expect(created).toEqual({
      ok: true,
      action: 'save_role',
      submissionId: submission,
      receipt: roleReceipt,
      message: 'Team administration change confirmed.',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('team_admin_commit', {
      p_org: org,
      p_action: 'save_role',
      p_input: {
        key: 'site_coord',
        name: 'Site Coordinator',
        permissions: ['project.view'],
      },
      p_submission: submission,
    });

    const assignReceipt = {
      action: 'set_member_role',
      membership_id: membership,
      role_id: role,
      remove: false,
    };
    mocks.rpc.mockResolvedValueOnce({ data: assignReceipt, error: null });
    const assigned = await commitTeamAdmin(
      {
        action: 'set_member_role',
        input: {
          membership_id: membership,
          role_id: role,
        },
      },
      submission,
    );
    expect(assigned.ok).toBe(true);
    expect(assigned.receipt).toEqual(assignReceipt);
  });

  it('reads exact receipts without mutating state and rejects excluded actions', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    const absent = await lookupTeamAdminReceipt(
      {
        action: 'set_membership_status',
        input: { membership_id: membership, status: 'suspended' },
      },
      submission,
    );
    expect(absent).toEqual({
      ok: false,
      message: 'No confirmed team administration receipt found.',
    });

    const excluded = await commitTeamAdmin(
      {
        action: 'create_invitation_code',
        input: { email: 'staff@example.test' },
      },
      submission,
    );
    expect(excluded.ok).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
