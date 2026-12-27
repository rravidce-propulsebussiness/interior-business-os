import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activeOrganization: vi.fn(),
  saveSignedAgreement: vi.fn(),
  createAgreementException: vi.fn(),
  lookupProjectAgreementReceipt: vi.fn(),
  assignConstructionRole: vi.fn(),
  deactivateConstructionRole: vi.fn(),
  lookupProjectRoleReceipt: vi.fn(),
}));

vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.activeOrganization,
}));
vi.mock('../../../dashboard/projects/[id]/site/actions', () => ({
  saveProjectSite: vi.fn(),
  uploadProjectSiteMedia: vi.fn(),
}));
vi.mock('../../../dashboard/projects/project-agreement-actions', () => ({
  prepareAgreementFromProjectQuote: vi.fn(),
}));
vi.mock('../../../dashboard/projects/project-next-actions', () => ({
  saveProjectSiteSurvey: vi.fn(),
  prepareProjectAdvanceInvoice: vi.fn(),
}));
vi.mock('../../../dashboard/projects/[id]/site/stage-schedule-actions', () => ({
  lookupProjectItemScheduleReceipt: vi.fn(),
  saveProjectItemSchedule: vi.fn(),
}));
vi.mock('../../../dashboard/projects/[id]/site/curing-actions', () => ({
  recordCuringRound: vi.fn(),
  createCuringPlan: vi.fn(),
  lookupProjectCuringReceipt: vi.fn(),
}));
vi.mock(
  '../../../dashboard/projects/[id]/site/stage-checklist-actions',
  () => ({
    saveProjectStageItem: vi.fn(),
    passProjectStageChecks: vi.fn(),
    recordHomeownerDirectSupplierCashPayment: vi.fn(),
  }),
);
vi.mock('../../../dashboard/projects/[id]/site/work-item-actions', () => ({
  updateWorkItem: vi.fn(),
  requestWorkItemMaterials: vi.fn(),
  lookupProjectWorkItemMaterialReceipt: vi.fn(),
}));
vi.mock('../../../dashboard/projects/project-design-actions', () => ({
  submitProjectDrawing: vi.fn(),
}));
vi.mock('../../../dashboard/projects/[id]/site/agreement-actions', () => ({
  saveSignedAgreement: mocks.saveSignedAgreement,
  createAgreementException: mocks.createAgreementException,
  lookupProjectAgreementReceipt: mocks.lookupProjectAgreementReceipt,
  waiveProjectAdvance: vi.fn(),
}));
vi.mock(
  '../../../dashboard/projects/[id]/site/material-delivery-actions',
  () => ({
    saveMaterialDelivery: vi.fn(),
    saveMaterialOrderAmount: vi.fn(),
    saveMaterialOrderPermission: vi.fn(),
  }),
);
vi.mock('../../../dashboard/projects/[id]/site/construction-actions', () => ({
  assignConstructionRole: mocks.assignConstructionRole,
  deactivateConstructionRole: mocks.deactivateConstructionRole,
  lookupProjectRoleReceipt: mocks.lookupProjectRoleReceipt,
  syncConstructionFromProjectAgreement: vi.fn(),
}));
vi.mock('../../../dashboard/projects/project-quotation-link-action', () => ({
  linkSavedQuotationToProject: vi.fn(),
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
vi.mock('./conditions', () => ({ deliverQuotationConditions: vi.fn() }));
vi.mock('./quotation-authoring', () => ({
  deliverQuotationAuthoring: vi.fn(),
}));

import { POST } from './route';

const user = '11111111-1111-4111-8111-111111111111';
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const owner = `${user}:${org}`;
const project = '22222222-2222-4222-8222-222222222222';
const contract = '33333333-3333-4333-8333-333333333333';
const media = '44444444-4444-4444-8444-444444444444';
const staff = '55555555-5555-4555-8555-555555555555';
const submission = '66666666-6666-4666-8666-666666666666';
const eventId = '77777777-7777-4777-8777-777777777777';
const roleEntry = '88888888-8888-4888-8888-888888888888';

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

describe('/api/mobile/editor agreement and project role receipt kinds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.activeOrganization.mockResolvedValue({
      userId: user,
      organizationId: org,
    });
  });

  it('routes project-agreement commit and read-only receipt lookups strictly', async () => {
    mocks.saveSignedAgreement.mockResolvedValue({
      saved: true,
      eventId,
      message: 'Signed agreement uploaded and recorded successfully.',
    });
    const commitRes = await post({
      owner,
      kind: 'project-agreement',
      submissionId: submission,
      input: {
        operation: 'agreement',
        projectId: project,
        target: { contractId: contract },
        values: {
          media_id: media,
          note: 'Signed agreement PDF checked and approved.',
        },
      },
    });
    expect(commitRes.status).toBe(200);
    expect(await commitRes.json()).toMatchObject({
      ok: true,
      operation: 'agreement',
      projectId: project,
      contractId: contract,
      submissionId: submission,
      eventId,
    });
    expect(mocks.lookupProjectAgreementReceipt).not.toHaveBeenCalled();

    mocks.lookupProjectAgreementReceipt.mockResolvedValue({
      saved: true,
      eventId,
      message: 'Agreement receipt confirmed.',
    });
    const receiptRes = await post({
      owner,
      kind: 'project-agreement-receipt',
      submissionId: submission,
      input: {
        operation: 'exception',
        projectId: project,
        target: { contractId: contract },
        values: {
          reason:
            'Authorized offline homeowner approval verified by company owner.',
          reference: 'OWNER-EXC-2026-01',
          media_id: media,
        },
      },
    });
    expect(receiptRes.status).toBe(200);
    expect(mocks.lookupProjectAgreementReceipt).toHaveBeenCalledWith(
      project,
      contract,
      'owner_exception',
      {
        reason:
          'Authorized offline homeowner approval verified by company owner.',
        reference: `OWNER-EXC-2026-01 · Scanned agreement PDF media [${media}]`,
      },
      submission,
    );
    expect(mocks.createAgreementException).not.toHaveBeenCalled();
  });

  it('routes project-role commit and read-only receipt lookups strictly', async () => {
    mocks.assignConstructionRole.mockResolvedValue({
      saved: true,
      id: roleEntry,
      message: 'Project role assigned.',
    });
    const assignRes = await post({
      owner,
      kind: 'project-role',
      submissionId: submission,
      input: {
        operation: 'role',
        projectId: project,
        target: {},
        values: { user_id: staff, role: 'supervisor' },
      },
    });
    expect(assignRes.status).toBe(200);
    expect(await assignRes.json()).toMatchObject({
      ok: true,
      operation: 'role',
      projectId: project,
      submissionId: submission,
      id: roleEntry,
    });

    mocks.lookupProjectRoleReceipt.mockResolvedValue({
      saved: true,
      id: roleEntry,
      message: 'Project role receipt confirmed.',
    });
    const readRes = await post({
      owner,
      kind: 'project-role-receipt',
      submissionId: submission,
      input: {
        operation: 'remove_role',
        projectId: project,
        target: { id: roleEntry, version: 2 },
        values: {},
      },
    });
    expect(readRes.status).toBe(200);
    expect(mocks.lookupProjectRoleReceipt).toHaveBeenCalledWith(
      project,
      'role_deactivate',
      { id: roleEntry, version: 2 },
      submission,
    );
    expect(mocks.deactivateConstructionRole).not.toHaveBeenCalled();
  });

  it('rejects missing submissionId or mismatched operations', async () => {
    const missing = await post({
      owner,
      kind: 'project-role',
      input: {
        operation: 'role',
        projectId: project,
        target: {},
        values: { user_id: staff, role: 'supervisor' },
      },
    });
    expect(missing.status).toBe(400);

    const mismatched = await post({
      owner,
      kind: 'project-agreement',
      submissionId: submission,
      input: {
        operation: 'role',
        projectId: project,
        target: {},
        values: {},
      },
    });
    expect(mismatched.status).toBe(400);
  });
});
