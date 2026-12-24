import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  schedule: vi.fn(),
  lookup: vi.fn(),
  other: vi.fn(),
  permission: vi.fn(),
}));
vi.mock('../app/dashboard/projects/[id]/site/stage-schedule-actions', () => ({
  saveProjectItemSchedule: mock.schedule,
  lookupProjectItemScheduleReceipt: mock.lookup,
}));
vi.mock('../app/dashboard/projects/[id]/site/actions', () => ({
  saveProjectSite: mock.other,
  uploadProjectSiteMedia: mock.other,
}));
vi.mock('../app/dashboard/projects/project-agreement-actions', () => ({
  prepareAgreementFromProjectQuote: mock.other,
}));
vi.mock('../app/dashboard/projects/project-next-actions', () => ({
  saveProjectSiteSurvey: mock.other,
  prepareProjectAdvanceInvoice: mock.other,
}));
vi.mock('../app/dashboard/projects/[id]/site/curing-actions', () => ({
  recordCuringRound: mock.other,
  createCuringPlan: mock.other,
  lookupProjectCuringReceipt: mock.other,
}));
vi.mock('../app/dashboard/projects/[id]/site/stage-checklist-actions', () => ({
  saveProjectStageItem: mock.other,
  passProjectStageChecks: mock.other,
  recordHomeownerDirectSupplierCashPayment: mock.other,
}));
vi.mock('../app/dashboard/projects/[id]/site/work-item-actions', () => ({
  updateWorkItem: mock.other,
  requestWorkItemMaterials: mock.other,
  lookupProjectWorkItemMaterialReceipt: mock.other,
}));
vi.mock('../app/dashboard/projects/project-design-actions', () => ({
  submitProjectDrawing: mock.other,
}));
vi.mock('../app/dashboard/projects/[id]/site/agreement-actions', () => ({
  saveSignedAgreement: mock.other,
  createAgreementException: mock.other,
  waiveProjectAdvance: mock.other,
}));
vi.mock(
  '../app/dashboard/projects/[id]/site/material-delivery-actions',
  () => ({
    saveMaterialDelivery: mock.other,
    saveMaterialOrderAmount: mock.other,
    saveMaterialOrderPermission: mock.permission,
  }),
);
vi.mock('../app/dashboard/projects/[id]/site/construction-actions', () => ({
  deactivateConstructionRole: mock.other,
  assignConstructionRole: mock.other,
  syncConstructionFromProjectAgreement: mock.other,
}));
vi.mock('../app/dashboard/projects/project-quotation-link-action', () => ({
  linkSavedQuotationToProject: mock.other,
}));
import { deliverSite } from '../app/api/mobile/editor/site';

const projectId = '11111111-1111-4111-8111-111111111111';
const stageId = '22222222-2222-4222-8222-222222222222';
const submissionId = '33333333-3333-4333-8333-333333333333';
const input = () => ({
  operation: 'schedule',
  projectId,
  target: {
    stageId,
    kind: 'work',
    index: 2,
    title: 'Footing layout',
    version: 7,
  },
  values: {
    planned_start: '2026-12-22',
    planned_finish: '2026-12-27',
    note: '  Keep lane open  ',
  },
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.schedule.mockResolvedValue({
    saved: true,
    message: 'Planned dates saved.',
    version: 8,
  });
  mock.lookup.mockResolvedValue({
    saved: true,
    message: 'Original receipt confirmed.',
    version: 8,
  });
  mock.other.mockResolvedValue({ saved: true, message: 'Other action saved.' });
  mock.permission.mockResolvedValue({
    saved: true,
    message: 'Permission saved.',
  });
});

it('passes the original UUID only to the protected commit adapter', async () => {
  expect(await deliverSite(input(), null, { submissionId })).toMatchObject({
    ok: true,
    version: 8,
  });
  expect(mock.schedule.mock.calls[0]?.[2]).toBe(submissionId);
  expect(mock.lookup).not.toHaveBeenCalled();
  expect(mock.other).not.toHaveBeenCalled();
});

it('routes receipt inspection exclusively to the read-only adapter with the exact original input', async () => {
  expect(
    await deliverSite(input(), null, { submissionId, receiptOnly: true }),
  ).toEqual({
    ok: true,
    operation: 'schedule',
    projectId,
    stageId,
    kind: 'work',
    index: 2,
    version: 8,
  });
  expect(mock.lookup).toHaveBeenCalledTimes(1);
  const [target, form, key] = mock.lookup.mock.calls[0]!;
  expect(target).toEqual({ projectId, ...input().target });
  expect([...form.entries()]).toEqual(Object.entries(input().values));
  expect(key).toBe(submissionId);
  expect(mock.schedule).not.toHaveBeenCalled();
  expect(mock.other).not.toHaveBeenCalled();
});

it.each([
  { saved: false, message: 'Receipt unknown' },
  { saved: true },
  { saved: true, version: 7 },
  { saved: true, version: 9 },
  { saved: 'true', version: 8 },
  { saved: true, version: '8' },
])(
  'retains an unknown or invalid lookup without sending the mutation: %j',
  async (result) => {
    mock.lookup.mockResolvedValue(result);
    const response = await deliverSite(input(), null, {
      submissionId,
      receiptOnly: true,
    });
    expect(response).toMatchObject({ ok: false });
    expect(response).not.toHaveProperty('version');
    expect(mock.lookup).toHaveBeenCalledTimes(1);
    expect(mock.schedule).not.toHaveBeenCalled();
    expect(mock.other).not.toHaveBeenCalled();
  },
);

it.each([
  { submissionId: '' },
  { submissionId: 'wrong' },
  { receiptOnly: true },
  { submissionId, receiptOnly: false },
  { submissionId, replay: true },
])(
  'rejects malformed internal receipt delivery options: %j',
  async (delivery) => {
    expect(await deliverSite(input(), null, delivery as never)).toMatchObject({
      ok: false,
    });
    expect(mock.lookup).not.toHaveBeenCalled();
    expect(mock.schedule).not.toHaveBeenCalled();
    expect(mock.other).not.toHaveBeenCalled();
  },
);

it('does not apply receipt lookup or commit options to a different site operation', async () => {
  const survey = {
    operation: 'survey',
    projectId,
    target: {},
    values: { kind: 'site', details: 'Survey text' },
  };
  expect(
    await deliverSite(survey, null, { submissionId, receiptOnly: true }),
  ).toMatchObject({ ok: false });
  expect(await deliverSite(survey, null, { submissionId })).toMatchObject({
    ok: false,
  });
  expect(mock.lookup).not.toHaveBeenCalled();
  expect(mock.schedule).not.toHaveBeenCalled();
  expect(mock.other).not.toHaveBeenCalled();
});

it('returns the exact submitted identity and canonical next version without dropping the receipt', async () => {
  expect(await deliverSite(input(), null)).toEqual({
    ok: true,
    operation: 'schedule',
    projectId,
    stageId,
    kind: 'work',
    index: 2,
    version: 8,
  });
  expect(mock.schedule).toHaveBeenCalledTimes(1);
  const [target, form] = mock.schedule.mock.calls[0]!;
  expect(target).toEqual({
    projectId,
    stageId,
    kind: 'work',
    index: 2,
    title: 'Footing layout',
    version: 7,
  });
  expect([...form.entries()]).toEqual(Object.entries(input().values));
  expect(mock.other).not.toHaveBeenCalled();
});

it.each(['work', 'check', 'test', 'qc', 'material'])(
  'retains the canonical legacy kind %s on an accepted receipt',
  async (kind) => {
    const command = input();
    command.target.kind = kind;
    expect(await deliverSite(command, null)).toMatchObject({
      ok: true,
      operation: 'schedule',
      kind,
      version: 8,
    });
  },
);

it.each([0, 2147483646])(
  'confirms integer boundary %i only after receiving its actual next version',
  async (version) => {
    const command = input();
    command.target.version = version;
    mock.schedule.mockResolvedValue({
      saved: true,
      message: 'Saved',
      version: version + 1,
    });
    expect(await deliverSite(command, null)).toMatchObject({
      ok: true,
      version: version + 1,
    });
  },
);

it.each([
  { saved: true },
  { saved: 'true', version: 8 },
  { saved: true, version: '8' },
  { saved: true, version: 7 },
  { saved: true, version: 9 },
  { saved: true, version: 8.5 },
  { saved: true, version: Number.NaN },
  { saved: false, version: 8, message: 'Review required' },
  { ok: true, version: 8, message: 'Not a schedule receipt' },
])(
  'does not turn an unconfirmed canonical result into a mobile acknowledgement: %j',
  async (result) => {
    mock.schedule.mockResolvedValue(result);
    const response = await deliverSite(input(), null);
    expect(response).toMatchObject({ ok: false });
    expect(response).not.toHaveProperty('version');
    expect(response).not.toHaveProperty('operation');
    expect(mock.schedule).toHaveBeenCalledTimes(1);
  },
);

it('preserves the canonical conflict/access rejection and never retries it', async () => {
  mock.schedule.mockResolvedValue({
    saved: false,
    message: 'Schedule changed; refresh before editing',
  });
  expect(await deliverSite(input(), null)).toEqual({
    ok: false,
    message: 'Schedule changed; refresh before editing',
  });
  expect(mock.schedule).toHaveBeenCalledTimes(1);
});

it.each([
  { version: 2147483647 },
  { version: -1 },
  { version: '7' },
  { index: 50 },
  { index: -1 },
  { index: 0.5 },
  { stageId: 'not-a-stage' },
  { kind: 'finish' },
  { title: 'A' },
  { extraAuthority: true },
])(
  'rejects malformed or overflow targets before dispatch: %j',
  async (target) => {
    expect(
      await deliverSite(
        { ...input(), target: { ...input().target, ...target } },
        null,
      ),
    ).toMatchObject({ ok: false });
    expect(mock.schedule).not.toHaveBeenCalled();
    expect(mock.other).not.toHaveBeenCalled();
  },
);

it('does not allow schedule values to introduce another operation or attachment', async () => {
  const command = input();
  expect(
    await deliverSite(
      { ...command, values: { ...command.values, status: 'done' } },
      null,
    ),
  ).toMatchObject({ ok: false });
  expect(
    await deliverSite(command, new File(['proof'], 'photo.jpg')),
  ).toMatchObject({ ok: false });
  expect(mock.schedule).not.toHaveBeenCalled();
  expect(mock.other).not.toHaveBeenCalled();
});

it('propagates an uncertain transport result without acknowledging or replaying it', async () => {
  mock.schedule.mockRejectedValue(new Error('Connection lost after dispatch'));
  await expect(deliverSite(input(), null)).rejects.toThrow(
    'Connection lost after dispatch',
  );
  expect(mock.schedule).toHaveBeenCalledTimes(1);
});

it('keeps the existing generic site acknowledgement for other site actions', async () => {
  expect(
    await deliverSite(
      {
        operation: 'survey',
        projectId,
        target: {},
        values: { kind: 'site', details: 'Existing survey' },
      },
      null,
    ),
  ).toEqual({
    ok: true,
    message: 'Other action saved.',
  });
  expect(mock.schedule).not.toHaveBeenCalled();
  expect(mock.other).toHaveBeenCalledTimes(1);
});

it('routes an explicitly reviewed permission change to its canonical writer', async () => {
  const permission = {
    operation: 'material_permission',
    projectId,
    values: { user_id: stageId, allowed: 'false' },
    target: {},
  };
  expect(await deliverSite(permission, null)).toEqual({
    ok: true,
    message: 'Permission saved.',
  });
  expect(mock.permission).toHaveBeenCalledTimes(1);
  const [project, form] = mock.permission.mock.calls[0]!;
  expect(project).toBe(projectId);
  expect([...form.entries()]).toEqual(Object.entries(permission.values));
  expect(mock.other).not.toHaveBeenCalled();
});

it('rejects invalid permission envelopes without a database writer', async () => {
  const permission = {
    operation: 'material_permission',
    projectId,
    values: { user_id: stageId, allowed: 'true' },
    target: {},
  };
  for (const invalid of [
    { ...permission, values: { user_id: stageId, allowed: 'yes' } },
    { ...permission, values: { user_id: 'wrong', allowed: 'true' } },
    { ...permission, values: { user_id: stageId } },
    { ...permission, target: { projectId: stageId } },
  ]) {
    expect(await deliverSite(invalid, null)).toMatchObject({ ok: false });
  }
  expect(
    await deliverSite(permission, null, { submissionId, receiptOnly: true }),
  ).toMatchObject({ ok: false });
  expect(mock.permission).not.toHaveBeenCalled();
  expect(mock.other).not.toHaveBeenCalled();
});
