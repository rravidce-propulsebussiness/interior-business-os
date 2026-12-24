import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activeOrganization: vi.fn(),
  commitTeamAdmin: vi.fn(),
  lookupTeamAdminReceipt: vi.fn(),
}));

vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.activeOrganization,
}));
vi.mock('../../../dashboard/company/team/receipt-actions', () => ({
  commitTeamAdmin: mocks.commitTeamAdmin,
  lookupTeamAdminReceipt: mocks.lookupTeamAdminReceipt,
}));
vi.mock('../../../dashboard/execution/boq-actions', () => ({
  saveManualBoq: vi.fn(),
}));
vi.mock('../../../dashboard/quotations/studio-actions', () => ({
  createStudioQuotation: vi.fn(),
}));
vi.mock('../../../dashboard/quotations/construction-actions', () => ({
  saveFloorwiseSftEstimate: vi.fn(),
}));
vi.mock('../../../dashboard/execution/cutlist/actions', () => ({
  saveInteriorProject: vi.fn(),
  saveInteriorDefaults: vi.fn(),
}));
vi.mock('../../../dashboard/finance/actions', () => ({
  financeCommand: vi.fn(),
}));
vi.mock('../../../dashboard/crm/leads/lead-project-actions', () => ({
  openOrCreateWonLeadProject: vi.fn(),
}));
vi.mock('../../../dashboard/crm/actions', () => ({
  runCrmCommand: vi.fn(),
}));
vi.mock('../../../dashboard/settings/payment-default-actions', () => ({
  saveConstructionPaymentDefaults: vi.fn(),
}));
vi.mock('./review', () => ({ deliverRecord: vi.fn() }));
vi.mock('./site', () => ({ deliverSite: vi.fn() }));
vi.mock('./conditions', () => ({ deliverQuotationConditions: vi.fn() }));
vi.mock('./quotation-authoring', () => ({
  deliverQuotationAuthoring: vi.fn(),
}));

import { POST } from './route';

const user = '11111111-1111-4111-8111-111111111111';
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const owner = `${user}:${org}`;
const submission = '22222222-2222-4222-8222-222222222222';
const role = '33333333-3333-4333-8333-333333333333';

const post = (body: unknown) =>
  POST(
    new Request('https://sghomesinterior.in/api/mobile/editor', {
      method: 'POST',
      headers: {
        origin: 'https://sghomesinterior.in',
        host: 'sghomesinterior.in',
        'content-type': 'application/json',
        'x-business-editor': '1',
      },
      body: JSON.stringify(body),
    }),
  );

describe('/api/mobile/editor team-admin receipt kinds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.activeOrganization.mockResolvedValue({
      userId: user,
      organizationId: org,
    });
  });

  it('dispatches commit and read-only receipt lookup strictly by distinct kind', async () => {
    mocks.commitTeamAdmin.mockResolvedValueOnce({
      ok: true,
      action: 'save_role',
      submissionId: submission,
      receipt: { action: 'save_role', id: role },
      message: 'Team administration change confirmed.',
    });
    const commitRes = await post({
      owner,
      kind: 'team-admin',
      submissionId: submission,
      input: {
        action: 'save_role',
        input: { key: 'coord', name: 'Coord', permissions: ['project.view'] },
      },
    });
    expect(commitRes.status).toBe(200);
    expect(mocks.commitTeamAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.lookupTeamAdminReceipt).not.toHaveBeenCalled();

    mocks.lookupTeamAdminReceipt.mockResolvedValueOnce({
      ok: true,
      action: 'save_role',
      submissionId: submission,
      receipt: { action: 'save_role', id: role },
      message: 'Team administration receipt confirmed.',
    });
    const readRes = await post({
      owner,
      kind: 'team-admin-receipt',
      submissionId: submission,
      input: {
        action: 'save_role',
        input: { key: 'coord', name: 'Coord', permissions: ['project.view'] },
      },
    });
    expect(readRes.status).toBe(200);
    expect(mocks.lookupTeamAdminReceipt).toHaveBeenCalledTimes(1);
    expect(mocks.commitTeamAdmin).toHaveBeenCalledTimes(1);
  });

  it('rejects missing submissionId', async () => {
    const res = await post({
      owner,
      kind: 'team-admin',
      input: {
        action: 'save_role',
        input: { key: 'coord', name: 'Coord', permissions: [] },
      },
    });
    expect(res.status).toBe(400);
  });
});
