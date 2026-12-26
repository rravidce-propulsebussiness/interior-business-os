import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  activeOrganization: vi.fn(),
  authenticate: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
  r2Enabled: vi.fn(),
  r2Key: vi.fn(),
  r2Hash: vi.fn(),
  r2Put: vi.fn(),
  r2Delete: vi.fn(),
  verifyQcEvidence: vi.fn(),
}));
vi.mock('./[id]/site/qc-evidence', () => ({
  verifyProjectStageQcEvidence: mock.verifyQcEvidence,
  createProjectStageQcUploadVerifier: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
// This harness exercises evidence and its canonical outcome. It must not load
// the unrelated material current-source reader when importing the site actions.
vi.mock('./[id]/site/material-transition-actions', () => ({
  saveHostedProjectMaterialTransition: vi.fn(() => {
    throw Error('Evidence must not submit a material transition');
  }),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.activeOrganization,
  serverServices: async () => ({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.authenticate },
  }),
}));
vi.mock('./[id]/site/r2-media', () => ({
  r2MediaEnabled: mock.r2Enabled,
  r2MediaKey: mock.r2Key,
  r2MediaHash: mock.r2Hash,
  r2MediaPut: mock.r2Put,
  r2MediaDelete: mock.r2Delete,
}));
import {
  discardProjectSiteMedia,
  uploadProjectSiteMedia,
} from './[id]/site/actions';
import { recordOnsiteStageQcItem } from './[id]/site/onsite-qc-actions';

const organizationId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const stageId = '33333333-3333-4333-8333-333333333333';
const photoId = '44444444-4444-4444-8444-444444444444';
const reviewId = '55555555-5555-4555-8555-555555555555';
const key = `site/${organizationId}/${projectId}/${photoId}`;

function mediaForm() {
  const form = new FormData();
  form.set(
    'file',
    new File([new Uint8Array([255, 216, 255, 217])], 'inspection.jpg', {
      type: 'image/jpeg',
    }),
  );
  form.set('category', 'inspection');
  return form;
}

function qcForm(decision: 'passed' | 'failed' = 'passed') {
  const form = mediaForm();
  form.set('onsite', 'yes');
  form.set('decision', decision);
  form.set('notes', '');
  return form;
}

function qcReceipt(decision: 'passed' | 'failed' = 'passed') {
  return {
    saved: true,
    review_id: reviewId,
    decision,
    rework_required: decision === 'failed',
  };
}

function response(name: string, args: Record<string, unknown>) {
  if (name === 'construction_stage_qc_item_command')
    return {
      data: qcReceipt(args.p_decision as 'passed' | 'failed'),
      error: null,
    };
  if (name === 'project_site_media_discard')
    return { data: { discarded: true, r2_key: key }, error: null };
  return { data: photoId, error: null };
}

function callsTo(name: string) {
  return mock.rpc.mock.calls.filter(([called]) => called === name);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mock.activeOrganization.mockResolvedValue({ organizationId });
  mock.authenticate.mockResolvedValue({ id: reviewId });
  mock.r2Enabled.mockReturnValue(true);
  mock.r2Key.mockReturnValue(key);
  mock.r2Hash.mockReturnValue('a'.repeat(64));
  mock.r2Put.mockResolvedValue(undefined);
  mock.r2Delete.mockResolvedValue(undefined);
  mock.verifyQcEvidence.mockResolvedValue(undefined);
  mock.rpc.mockImplementation(async (name, args) => response(name, args));
});

describe('committed project evidence', () => {
  it.each(['passed', 'failed'] as const)(
    'keeps a committed %s QC finding and its new photo when both refreshes fail',
    async (decision) => {
      mock.revalidate.mockImplementation(() => {
        throw new Error('Cache unavailable after commit');
      });
      const result = await recordOnsiteStageQcItem(
        projectId,
        stageId,
        0,
        qcForm(decision),
      );
      expect(result.saved).toBe(true);
      expect(mock.verifyQcEvidence).toHaveBeenCalledExactlyOnceWith(
        { rpc: mock.rpc },
        organizationId,
        projectId,
        reviewId,
        photoId,
      );
      expect(callsTo('project_site_media_put_r2')).toHaveLength(1);
      expect(callsTo('construction_stage_qc_item_command')).toEqual([
        [
          'construction_stage_qc_item_command',
          {
            p_org: organizationId,
            p_project: projectId,
            p_stage: stageId,
            p_index: 0,
            p_decision: decision,
            p_notes: '',
            p_photo: photoId,
            p_visited: true,
          },
        ],
      ]);
      expect(callsTo('project_site_media_discard')).toHaveLength(0);
      expect(mock.r2Delete).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'returns the committed media ID after a refresh failure with R2 %s',
    async (r2) => {
      mock.r2Enabled.mockReturnValue(r2);
      mock.revalidate.mockImplementation(() => {
        throw new Error('Cache unavailable');
      });
      expect(await uploadProjectSiteMedia(projectId, mediaForm())).toEqual({
        saved: true,
        mediaId: photoId,
        message: 'Media saved privately to this project.',
      });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.rpc.mock.calls[0]?.[0]).toBe(
        r2 ? 'project_site_media_put_r2' : 'project_site_media_put',
      );
      expect(mock.r2Delete).not.toHaveBeenCalled();
    },
  );

  it('keeps existing project evidence when QC is refused', async () => {
    const form = qcForm();
    form.delete('file');
    form.set('photo_id', photoId);
    mock.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Inspector access required' },
    });
    expect(
      await recordOnsiteStageQcItem(projectId, stageId, 0, form),
    ).toMatchObject({ saved: false, message: 'Inspector access required' });
    expect(callsTo('project_site_media_discard')).toHaveLength(0);
    expect(mock.r2Put).not.toHaveBeenCalled();
    expect(mock.r2Delete).not.toHaveBeenCalled();
  });

  it('only discards a new QC upload after an explicit database refusal', async () => {
    mock.rpc.mockImplementation(async (name, args) =>
      name === 'construction_stage_qc_item_command'
        ? {
            data: null,
            error: { code: '23514', message: 'Field check needs rework' },
          }
        : response(name, args),
    );
    expect(
      await recordOnsiteStageQcItem(projectId, stageId, 0, qcForm()),
    ).toMatchObject({ saved: false, message: 'Field check needs rework' });
    expect(callsTo('project_site_media_discard')).toEqual([
      [
        'project_site_media_discard',
        { p_org: organizationId, p_project: projectId, p_media: photoId },
      ],
    ]);
    expect(mock.r2Delete).toHaveBeenCalledExactlyOnceWith(key);
  });

  it.each([
    { discarded: false, r2_key: '' },
    { discarded: false, r2_key: key },
    { r2_key: key },
    null,
  ])(
    'does not delete an object without confirmed database disposal: %#',
    async (data) => {
      mock.rpc.mockResolvedValue({ data, error: null });
      await discardProjectSiteMedia(projectId, photoId);
      expect(mock.r2Delete).not.toHaveBeenCalled();
    },
  );

  it('does not upload an inspection without the actual on-site confirmation', async () => {
    const form = qcForm();
    form.delete('onsite');
    expect(
      await recordOnsiteStageQcItem(projectId, stageId, 0, form),
    ).toMatchObject({ saved: false });
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.r2Put).not.toHaveBeenCalled();
  });

  it('retains newly uploaded evidence when exact R2 byte verification is uncertain before the canonical QC call', async () => {
    mock.verifyQcEvidence.mockRejectedValueOnce(
      Error('Original photograph retrieval uncertain'),
    );
    expect(
      await recordOnsiteStageQcItem(projectId, stageId, 0, qcForm()),
    ).toMatchObject({
      saved: false,
      message: 'Original photograph retrieval uncertain',
    });
    expect(callsTo('construction_stage_qc_item_command')).toHaveLength(0);
    expect(callsTo('project_site_media_discard')).toHaveLength(0);
    expect(mock.r2Delete).not.toHaveBeenCalled();
  });
});

describe('uncertain project evidence delivery', () => {
  it.each(['construction_stage_qc_item_command', 'project_site_media_put_r2'])(
    'retains the photo after a lost %s response',
    async (lostOperation) => {
      mock.rpc.mockImplementation(async (name, args) => {
        if (name === lostOperation)
          throw new Error('Response lost after database commit');
        return response(name, args);
      });
      expect(
        await recordOnsiteStageQcItem(projectId, stageId, 0, qcForm()),
      ).toMatchObject({ saved: false });
      expect(callsTo(lostOperation)).toHaveLength(1);
      expect(callsTo('project_site_media_discard')).toHaveLength(0);
      expect(mock.r2Delete).not.toHaveBeenCalled();
    },
  );

  it.each(['', '08006', '40003', 'PGRST000', 'UNKNOWN'])(
    'holds both storage and QC uncertainty for error code %s',
    async (code) => {
      for (const lostOperation of [
        'project_site_media_put_r2',
        'construction_stage_qc_item_command',
      ]) {
        mock.rpc.mockClear();
        mock.rpc.mockImplementation(async (name, args) =>
          name === lostOperation
            ? { data: null, error: { code, message: 'Delivery uncertain' } }
            : response(name, args),
        );
        expect(
          await recordOnsiteStageQcItem(projectId, stageId, 0, qcForm()),
        ).toMatchObject({ saved: false });
        expect(callsTo('project_site_media_discard')).toHaveLength(0);
        expect(mock.r2Delete).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    null,
    { ...qcReceipt(), saved: false },
    { ...qcReceipt(), review_id: 'not-a-review-id' },
    { ...qcReceipt(), decision: 'failed' },
    { ...qcReceipt(), rework_required: true },
  ])(
    'retains unconfirmed QC evidence for malformed receipt %#',
    async (data) => {
      mock.rpc.mockImplementation(async (name, args) =>
        name === 'construction_stage_qc_item_command'
          ? { data, error: null }
          : response(name, args),
      );
      expect(
        await recordOnsiteStageQcItem(projectId, stageId, 0, qcForm()),
      ).toMatchObject({
        saved: false,
        message: expect.stringContaining('not confirmed'),
      });
      expect(callsTo('project_site_media_discard')).toHaveLength(0);
      expect(mock.r2Delete).not.toHaveBeenCalled();
    },
  );

  it.each([null, '', 'not-a-media-id'])(
    'retains an R2 object without claiming its malformed receipt is saved: %s',
    async (data) => {
      mock.rpc.mockResolvedValue({ data, error: null });
      expect(
        await uploadProjectSiteMedia(projectId, mediaForm()),
      ).toMatchObject({
        saved: false,
        message: expect.stringContaining('not confirmed'),
      });
      expect(mock.r2Delete).not.toHaveBeenCalled();
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it.each(['22023', '23514', '42501'])(
    'cleans only a refused R2 registration for PostgreSQL %s',
    async (code) => {
      mock.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Upload refused' },
      });
      expect(
        await uploadProjectSiteMedia(projectId, mediaForm()),
      ).toMatchObject({
        saved: false,
        message: 'Upload refused',
      });
      expect(mock.r2Delete).toHaveBeenCalledExactlyOnceWith(key);
    },
  );

  it('preserves the canonical refusal if best-effort R2 cleanup fails', async () => {
    mock.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Project media access denied' },
    });
    mock.r2Delete.mockRejectedValue(new Error('Storage unavailable'));
    expect(await uploadProjectSiteMedia(projectId, mediaForm())).toMatchObject({
      saved: false,
      message: 'Project media access denied',
    });
  });
});
