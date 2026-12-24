import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const uploadProjectSiteMedia = vi.hoisted(() => vi.fn());

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    organizationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  }),
  serverServices: async () => ({
    authorization: { requireAuthenticatedUser: async () => ({}) },
    client: { rpc },
  }),
}));
vi.mock('./actions', () => ({ uploadProjectSiteMedia }));
vi.mock('./qc-evidence', () => ({ verifyProjectStageQcEvidence: vi.fn() }));
vi.mock('../../project-stage-field-data', () => ({
  parseProjectStageFieldContext: vi.fn(),
}));

import {
  attachCuringRoundPhoto,
  createCuringPlan,
  lookupProjectCuringReceipt,
  recordCuringRound,
} from './curing-actions';
import {
  lookupProjectWorkItemMaterialReceipt,
  requestWorkItemMaterials,
} from './work-item-actions';

const project = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const stage = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const plan = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const submission = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const gate = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

beforeEach(() => {
  rpc.mockReset();
  uploadProjectSiteMedia.mockReset();
});

describe('curing and work-item material receipt actions', () => {
  it('routes recordCuringRound through project_curing_commit when submissionId is supplied', async () => {
    rpc.mockResolvedValueOnce({
      data: { action: 'round_record', id: gate, late: true },
      error: null,
    });
    const form = new FormData();
    form.set('plan_id', plan);
    form.set('round_at', '2026-12-24T07:00:00+05:30');
    form.set('remarks', 'Slab ponded thoroughly');
    const result = await recordCuringRound(project, form, submission);
    expect(result).toEqual({
      saved: true,
      id: gate,
      late: true,
      message: 'Curing round recorded.',
    });
    expect(rpc).toHaveBeenCalledWith('project_curing_commit', {
      p_org: org,
      p_project: project,
      p_action: 'round_record',
      p_input: {
        plan_id: plan,
        round_at: '2026-12-24T07:00:00+05:30',
        remarks: 'Slab ponded thoroughly',
      },
      p_submission: submission,
    });
  });

  it('routes createCuringPlan through project_curing_commit when submissionId is supplied', async () => {
    rpc.mockResolvedValueOnce({
      data: { action: 'plan_create', id: plan },
      error: null,
    });
    const form = new FormData();
    form.set('stage_id', stage);
    form.set('title', 'Slab curing');
    form.set('spec_reference', 'STR-01 clause 3');
    form.set('starts_on', '2026-12-24');
    form.set('ends_on', '2027-04-23');
    form.set('round_times', '07:00,12:00,17:00');
    form.set('grace_minutes', '60');
    const result = await createCuringPlan(project, form, submission);
    expect(result.saved).toBe(true);
    expect(result.id).toBe(plan);
    expect(rpc).toHaveBeenCalledWith(
      'project_curing_commit',
      expect.objectContaining({
        p_org: org,
        p_project: project,
        p_action: 'plan_create',
        p_submission: submission,
      }),
    );
  });

  it('looks up curing receipts read-only', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    const missing = await lookupProjectCuringReceipt(
      project,
      'round_record',
      { plan_id: plan },
      submission,
    );
    expect(missing).toEqual({
      saved: false,
      message: 'No confirmed curing receipt found.',
    });
    expect(rpc).toHaveBeenCalledWith('project_curing_receipt_read', {
      p_org: org,
      p_project: project,
      p_action: 'round_record',
      p_input: { plan_id: plan },
      p_submission: submission,
    });
  });

  it('routes requestWorkItemMaterials through commit and lookup RPCs when submissionId is supplied', async () => {
    const materialId = '12121212-1212-4212-8212-121212121212';
    rpc.mockResolvedValueOnce({
      data: { count: 1, stage_id: stage, material_ids: [materialId] },
      error: null,
    });
    const form = new FormData();
    form.set(
      'items',
      JSON.stringify([
        {
          item: 'Cement (OPC 53)',
          quantity: '10',
          unit: 'bags',
          required_date: '2026-12-25',
        },
      ]),
    );
    const created = await requestWorkItemMaterials(
      { projectId: project, stageId: stage, index: 0 },
      form,
      submission,
    );
    expect(created).toEqual({
      saved: true,
      materialIds: [materialId],
      message: '1 material request sent for approval.',
    });
    expect(rpc).toHaveBeenCalledWith(
      'project_work_item_material_commit',
      expect.objectContaining({
        p_org: org,
        p_project: project,
        p_stage: stage,
        p_index: 0,
        p_submission: submission,
      }),
    );

    rpc.mockResolvedValueOnce({
      data: { count: 1, stage_id: stage, material_ids: [materialId] },
      error: null,
    });
    const found = await lookupProjectWorkItemMaterialReceipt(
      { projectId: project, stageId: stage, index: 0 },
      form,
      submission,
    );
    expect(found).toEqual({
      saved: true,
      materialIds: [materialId],
      message: 'Material request receipt confirmed.',
    });
    expect(rpc).toHaveBeenCalledWith(
      'project_work_item_material_receipt_read',
      expect.objectContaining({ p_submission: submission }),
    );
  });

  it('recovers curing round photo independently without re-recording the round', async () => {
    const gateId = '99999999-9999-4999-8999-999999999999';
    const mediaId = '88888888-8888-4888-8888-888888888888';
    uploadProjectSiteMedia.mockResolvedValueOnce({ saved: true, mediaId });
    rpc.mockResolvedValueOnce({ data: { id: gateId }, error: null });

    const form = new FormData();
    form.set(
      'file',
      new File([new Uint8Array([0xff, 0xd8, 0xff])], 'curing.jpg', {
        type: 'image/jpeg',
      }),
    );
    form.set('round_at', '2026-12-24T09:00:00+05:30');
    const result = await attachCuringRoundPhoto(project, gateId, form);
    expect(result).toEqual({
      saved: true,
      id: gateId,
      message: 'Curing round photo attached.',
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('project_curing_command', {
      p_org: org,
      p_project: project,
      p_action: 'round_photo',
      p_input: { gate_id: gateId, photo_id: mediaId },
    });
  });
});
