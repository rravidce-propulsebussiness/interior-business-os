import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activeOrganization: vi.fn(),
  commitProjectCommercial: vi.fn(),
  lookupProjectCommercialReceipt: vi.fn(),
}));

vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.activeOrganization,
}));
vi.mock(
  '../../../dashboard/projects/project-commercial-receipt-actions',
  () => ({
    commitProjectCommercial: mocks.commitProjectCommercial,
    lookupProjectCommercialReceipt: mocks.lookupProjectCommercialReceipt,
  }),
);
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
const project = '22222222-2222-4222-8222-222222222222';
const submission = '33333333-3333-4333-8333-333333333333';
const invoice = '44444444-4444-4444-8444-444444444444';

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

describe('/api/mobile/editor project-commercial receipt kinds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.activeOrganization.mockResolvedValue({
      userId: user,
      organizationId: org,
    });
  });

  it('routes commit and read-only receipt lookups strictly by kind', async () => {
    mocks.commitProjectCommercial.mockResolvedValueOnce({
      ok: true,
      projectId: project,
      action: 'advance_proforma',
      submissionId: submission,
      receipt: { action: 'advance_proforma', invoice_id: invoice },
      message: 'Project commercial decision confirmed.',
    });
    const res = await post({
      owner,
      kind: 'project-commercial',
      submissionId: submission,
      input: {
        projectId: project,
        action: 'advance_proforma',
        input: { percent: 20 },
      },
    });
    expect(res.status).toBe(200);
    expect(mocks.commitProjectCommercial).toHaveBeenCalledTimes(1);
    expect(mocks.lookupProjectCommercialReceipt).not.toHaveBeenCalled();

    mocks.lookupProjectCommercialReceipt.mockResolvedValueOnce({
      ok: true,
      projectId: project,
      action: 'advance_proforma',
      submissionId: submission,
      receipt: { action: 'advance_proforma', invoice_id: invoice },
      message: 'Project commercial receipt confirmed.',
    });
    const readRes = await post({
      owner,
      kind: 'project-commercial-receipt',
      submissionId: submission,
      input: {
        projectId: project,
        action: 'advance_proforma',
        input: { percent: 20 },
      },
    });
    expect(readRes.status).toBe(200);
    expect(mocks.lookupProjectCommercialReceipt).toHaveBeenCalledTimes(1);
    expect(mocks.commitProjectCommercial).toHaveBeenCalledTimes(1);
  });

  it('rejects missing submissionId', async () => {
    const res = await post({
      owner,
      kind: 'project-commercial',
      input: {
        projectId: project,
        action: 'advance_waive',
        input: { reason: 'Authorized owner decision verified.' },
      },
    });
    expect(res.status).toBe(400);
  });
});
