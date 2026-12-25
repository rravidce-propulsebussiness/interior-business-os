import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  recordCuringRound: vi.fn(),
  createCuringPlan: vi.fn(),
  lookupProjectCuringReceipt: vi.fn(),
  requestWorkItemMaterials: vi.fn(),
  lookupProjectWorkItemMaterialReceipt: vi.fn(),
  unexpected: vi.fn(() => {
    throw new Error('Unexpected action invocation');
  }),
}));

vi.mock('../app/dashboard/projects/[id]/site/curing-actions', () => ({
  recordCuringRound: mock.recordCuringRound,
  createCuringPlan: mock.createCuringPlan,
  lookupProjectCuringReceipt: mock.lookupProjectCuringReceipt,
}));
vi.mock('../app/dashboard/projects/[id]/site/work-item-actions', () => ({
  updateWorkItem: mock.unexpected,
  requestWorkItemMaterials: mock.requestWorkItemMaterials,
  lookupProjectWorkItemMaterialReceipt:
    mock.lookupProjectWorkItemMaterialReceipt,
}));
vi.mock('../app/dashboard/projects/[id]/site/stage-schedule-actions', () => ({
  saveProjectItemSchedule: mock.unexpected,
  lookupProjectItemScheduleReceipt: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/[id]/site/actions', () => ({
  saveProjectSite: mock.unexpected,
  uploadProjectSiteMedia: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/project-agreement-actions', () => ({
  prepareAgreementFromProjectQuote: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/project-next-actions', () => ({
  saveProjectSiteSurvey: mock.unexpected,
  prepareProjectAdvanceInvoice: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/[id]/site/stage-checklist-actions', () => ({
  saveProjectStageItem: mock.unexpected,
  passProjectStageChecks: mock.unexpected,
  recordHomeownerDirectSupplierCashPayment: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/project-design-actions', () => ({
  submitProjectDrawing: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/[id]/site/agreement-actions', () => ({
  saveSignedAgreement: mock.unexpected,
  createAgreementException: mock.unexpected,
  waiveProjectAdvance: mock.unexpected,
}));
vi.mock(
  '../app/dashboard/projects/[id]/site/material-delivery-actions',
  () => ({
    saveMaterialDelivery: mock.unexpected,
    saveMaterialOrderAmount: mock.unexpected,
    saveMaterialOrderPermission: mock.unexpected,
  }),
);
vi.mock('../app/dashboard/projects/[id]/site/construction-actions', () => ({
  deactivateConstructionRole: mock.unexpected,
  assignConstructionRole: mock.unexpected,
  syncConstructionFromProjectAgreement: mock.unexpected,
}));
vi.mock('../app/dashboard/projects/project-quotation-link-action', () => ({
  linkSavedQuotationToProject: mock.unexpected,
}));

import { deliverSite } from '../app/api/mobile/editor/site';

const projectId = '11111111-1111-4111-8111-111111111111';
const stageId = '22222222-2222-4222-8222-222222222222';
const planId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const gateId = '55555555-5555-4555-8555-555555555555';
const materialId = '66666666-6666-4666-8666-666666666666';

beforeEach(() => {
  mock.recordCuringRound.mockReset();
  mock.createCuringPlan.mockReset();
  mock.lookupProjectCuringReceipt.mockReset();
  mock.requestWorkItemMaterials.mockReset();
  mock.lookupProjectWorkItemMaterialReceipt.mockReset();
});

describe('mobile curing and material request receipt delivery', () => {
  const curingCommand = {
    operation: 'curing',
    projectId,
    values: {
      plan_id: planId,
      round_at: '2026-12-24T07:00:00+05:30',
      remarks: 'Slab ponded thoroughly',
    },
    target: {},
  };
  const planCommand = {
    operation: 'plan',
    projectId,
    values: {
      stage_id: stageId,
      title: 'Slab curing',
      spec_reference: 'STR-01 clause 3',
      starts_on: '2026-12-24',
      ends_on: '2027-04-23',
      round_times: '07:00,12:00,17:00',
      grace_minutes: '60',
    },
    target: {},
  };
  const materialsCommand = {
    operation: 'materials',
    projectId,
    values: {
      items: JSON.stringify([
        {
          item: 'Cement (OPC 53)',
          quantity: '10',
          unit: 'bags',
          required_date: '2026-12-25',
        },
      ]),
    },
    target: { stageId, index: 0 },
  };

  it('commits curing rounds and retains receipt id/late when attached photo fails', async () => {
    mock.recordCuringRound.mockResolvedValueOnce({
      saved: true,
      id: gateId,
      late: true,
      message: 'Round recorded, but the photo failed: storage full',
    });
    const response = await deliverSite(
      curingCommand,
      new File(['img'], 'proof.jpg', { type: 'image/jpeg' }),
      { submissionId },
    );
    expect(response).toEqual({
      ok: false,
      operation: 'curing',
      projectId,
      submissionId,
      id: gateId,
      late: true,
      message: 'Round recorded, but the photo failed: storage full',
    });
    expect(mock.recordCuringRound).toHaveBeenCalledWith(
      projectId,
      expect.any(FormData),
      submissionId,
    );
  });

  it('looks up curing and plan receipts read-only without invoking mutations', async () => {
    mock.lookupProjectCuringReceipt.mockResolvedValueOnce({
      saved: true,
      id: gateId,
      late: false,
      message: 'Curing receipt confirmed.',
    });
    const found = await deliverSite(curingCommand, null, {
      submissionId,
      receiptOnly: true,
    });
    expect(found).toMatchObject({
      ok: true,
      operation: 'curing',
      id: gateId,
      late: false,
      submissionId,
    });
    expect(mock.recordCuringRound).not.toHaveBeenCalled();

    // Receipt-only lookups reject attached files.
    const withFile = await deliverSite(
      curingCommand,
      new File(['img'], 'proof.jpg', { type: 'image/jpeg' }),
      { submissionId, receiptOnly: true },
    );
    expect(withFile.ok).toBe(false);
    expect(mock.lookupProjectCuringReceipt).toHaveBeenCalledTimes(1);

    // Plans reject attached files and commit with submissionId.
    const planWithFile = await deliverSite(
      planCommand,
      new File(['img'], 'proof.jpg', { type: 'image/jpeg' }),
      { submissionId },
    );
    expect(planWithFile.ok).toBe(false);
    mock.createCuringPlan.mockResolvedValueOnce({
      saved: true,
      id: planId,
      message: 'Curing schedule approved. Rounds now appear for the site team.',
    });
    const planSaved = await deliverSite(planCommand, null, { submissionId });
    expect(planSaved).toMatchObject({
      ok: true,
      operation: 'plan',
      id: planId,
      submissionId,
    });
  });

  it('commits and looks up work-item material requests with exact materialIds', async () => {
    mock.requestWorkItemMaterials.mockResolvedValueOnce({
      saved: true,
      materialIds: [materialId],
      message: '1 material request sent for approval.',
    });
    const committed = await deliverSite(materialsCommand, null, {
      submissionId,
    });
    expect(committed).toEqual({
      ok: true,
      operation: 'materials',
      projectId,
      stageId,
      index: 0,
      submissionId,
      materialIds: [materialId],
      message: '1 material request sent for approval.',
    });
    expect(mock.requestWorkItemMaterials).toHaveBeenCalledWith(
      { projectId, stageId, index: 0 },
      expect.any(FormData),
      submissionId,
    );

    mock.lookupProjectWorkItemMaterialReceipt.mockResolvedValueOnce({
      saved: true,
      materialIds: [materialId],
      message: 'Material request receipt confirmed.',
    });
    const lookedUp = await deliverSite(materialsCommand, null, {
      submissionId,
      receiptOnly: true,
    });
    expect(lookedUp).toMatchObject({
      ok: true,
      operation: 'materials',
      submissionId,
      materialIds: [materialId],
    });
    expect(mock.requestWorkItemMaterials).toHaveBeenCalledTimes(1);
    expect(
      (
        await deliverSite(
          materialsCommand,
          new File(['x'], 'a.pdf', { type: 'application/pdf' }),
          { submissionId },
        )
      ).ok,
    ).toBe(false);
  });
});
