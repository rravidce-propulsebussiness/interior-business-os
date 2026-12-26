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

import {
  createAgreementException,
  lookupProjectAgreementReceipt,
  recordSignedAgreement,
  revokeAgreementClearance,
} from './agreement-actions';
import {
  assignConstructionRole,
  deactivateConstructionRole,
  lookupProjectRoleReceipt,
} from './construction-actions';

const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const project = '11111111-1111-4111-8111-111111111111';
const contract = '22222222-2222-4222-8222-222222222222';
const media = '33333333-3333-4333-8333-333333333333';
const staff = '44444444-4444-4444-8444-444444444444';
const submission = '55555555-5555-4555-8555-555555555555';
const eventId = '66666666-6666-4666-8666-666666666666';
const roleEntry = '77777777-7777-4777-8777-777777777777';

describe('agreement and project role idempotent receipts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: staff });
    mocks.activeOrganization.mockResolvedValue({ organizationId: org });
  });

  it('commits signed PDF, exception and revoke using project_agreement_commit when submissionId is provided', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        action: 'record_signed_pdf',
        contract_id: contract,
        event_id: eventId,
      },
      error: null,
    });
    const signed = new FormData();
    signed.set('media_id', media);
    signed.set('note', 'Signed agreement received and verified.');
    const r1 = await recordSignedAgreement(
      project,
      contract,
      signed,
      submission,
    );
    expect(r1).toEqual({
      saved: true,
      eventId,
      message: 'Agreement record saved. The contract history is preserved.',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('project_agreement_commit', {
      p_org: org,
      p_project: project,
      p_contract: contract,
      p_action: 'record_signed_pdf',
      p_input: {
        media_id: media,
        note: 'Signed agreement received and verified.',
      },
      p_submission: submission,
    });

    mocks.rpc.mockResolvedValueOnce({
      data: {
        action: 'owner_exception',
        contract_id: contract,
        event_id: eventId,
      },
      error: null,
    });
    const exc = new FormData();
    exc.set(
      'reason',
      'Authorized offline homeowner approval recorded with owner consent.',
    );
    exc.set('reference', 'OWNER-EXC-2026-01');
    const r2 = await createAgreementException(
      project,
      contract,
      exc,
      submission,
    );
    expect(r2.saved).toBe(true);
    expect(r2.eventId).toBe(eventId);

    mocks.rpc.mockResolvedValueOnce({
      data: { action: 'revoke', contract_id: contract, event_id: eventId },
      error: null,
    });
    const r3 = await revokeAgreementClearance(
      project,
      contract,
      eventId,
      'Revoking previous clearance after client revision.',
      submission,
    );
    expect(r3.saved).toBe(true);
    expect(r3.eventId).toBe(eventId);
  });

  it('reads exact agreement receipts without mutating state', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    const missing = await lookupProjectAgreementReceipt(
      project,
      contract,
      'owner_exception',
      { reason: 'example', reference: 'REF-1234' },
      submission,
    );
    expect(missing).toEqual({
      saved: false,
      message: 'No confirmed agreement receipt found.',
    });

    mocks.rpc.mockResolvedValueOnce({
      data: {
        action: 'owner_exception',
        contract_id: contract,
        event_id: eventId,
      },
      error: null,
    });
    const found = await lookupProjectAgreementReceipt(
      project,
      contract,
      'owner_exception',
      { reason: 'example', reference: 'REF-1234' },
      submission,
    );
    expect(found).toEqual({
      saved: true,
      eventId,
      message: 'Agreement receipt confirmed.',
    });
  });

  it('commits and looks up project role assign/deactivate receipts', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: { action: 'role_assign', id: roleEntry },
      error: null,
    });
    const assign = new FormData();
    assign.set('user_id', staff);
    assign.set('role', 'supervisor');
    const a = await assignConstructionRole(project, assign, submission);
    expect(a).toEqual({
      saved: true,
      id: roleEntry,
      message: 'Project role assigned.',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('project_role_commit', {
      p_org: org,
      p_project: project,
      p_action: 'role_assign',
      p_input: { user_id: staff, role: 'supervisor' },
      p_submission: submission,
    });

    mocks.rpc.mockResolvedValueOnce({
      data: { action: 'role_deactivate', id: roleEntry },
      error: null,
    });
    const d = await deactivateConstructionRole(
      project,
      roleEntry,
      2,
      submission,
    );
    expect(d).toEqual({
      saved: true,
      id: roleEntry,
      message: 'Project role deactivated; history retained.',
    });

    mocks.rpc.mockResolvedValueOnce({
      data: { action: 'role_assign', id: roleEntry },
      error: null,
    });
    const looked = await lookupProjectRoleReceipt(
      project,
      'role_assign',
      { user_id: staff, role: 'supervisor' },
      submission,
    );
    expect(looked).toEqual({
      saved: true,
      id: roleEntry,
      message: 'Project role receipt confirmed.',
    });
  });
});
