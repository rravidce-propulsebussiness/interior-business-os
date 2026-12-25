import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  services: vi.fn(),
  authenticate: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
  evidence: vi.fn(),
  configured: vi.fn(),
  verifier: vi.fn(),
  proof: vi.fn(),
  put: vi.fn(),
  discard: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  activeOrganization: mock.active,
}));
vi.mock('../app/dashboard/projects/[id]/site/actions', () => ({
  uploadProjectSiteMedia: vi.fn(),
  discardProjectSiteMedia: mock.discard,
}));
vi.mock('../app/dashboard/projects/[id]/site/qc-evidence', () => ({
  verifyProjectStageQcEvidence: mock.evidence,
  createProjectStageQcUploadVerifier: mock.verifier,
}));
vi.mock('../app/dashboard/projects/[id]/site/r2-media', async (original) => ({
  ...(await original<object>()),
  r2MediaEnabled: mock.configured,
  r2MediaPutRetained: mock.put,
}));
import { deliverProjectQc } from '../app/api/mobile/editor/project-qc';
import {
  lookupProjectStageQc,
  submitProjectStageQc,
} from '../app/dashboard/projects/[id]/site/onsite-qc-actions';
import {
  qcActor,
  qcBytes,
  qcCommand,
  qcDatabaseReceipt,
  qcFile,
  qcOrg,
  qcOther,
  qcPhoto,
  qcProject,
  qcSubmission,
  qcTarget,
  qcUpload,
} from './mobile-project-qc-fixtures';
let command = qcCommand();
const args = () => ({
  p_org: qcOrg,
  p_project: qcProject,
  p_target: command.target,
  p_values: command.values,
  p_submission: qcSubmission,
});
beforeEach(() => {
  vi.resetAllMocks();
  command = qcCommand();
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.authenticate },
  });
  mock.authenticate.mockResolvedValue({ id: qcActor });
  mock.active.mockResolvedValue({ organizationId: qcOrg });
  mock.evidence.mockResolvedValue(qcPhoto);
  mock.configured.mockReturnValue(false);
  mock.verifier.mockReturnValue({ verifyUpload: mock.proof });
  mock.rpc.mockImplementation(async (name) => ({
    error: null,
    data:
      name === 'construction_stage_qc_receipt_read'
        ? null
        : name === 'construction_stage_qc_upload_prepare'
          ? {
              organization_id: qcOrg,
              project_id: qcProject,
              submission_id: qcSubmission,
              target: command.target,
              values: command.values,
              upload_id: qcOther,
              storage: mock.configured() ? 'r2' : 'postgres',
            }
          : qcDatabaseReceipt(command),
  }));
});
describe('retained QC delivery with original photo evidence', () => {
  it('verifies exact existing evidence before the one canonical atomic writer', async () => {
    expect(await deliverProjectQc(command, qcSubmission)).toMatchObject({
      ok: true,
      reviewId: qcOther,
      photoId: qcPhoto.mediaId,
    });
    expect(mock.evidence).toHaveBeenCalledExactlyOnceWith(
      { rpc: mock.rpc },
      qcOrg,
      qcProject,
      qcActor,
      qcPhoto.mediaId,
      qcPhoto,
    );
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      'construction_stage_qc_receipt_read',
      'construction_stage_qc_commit',
    ]);
    expect(mock.rpc).toHaveBeenLastCalledWith('construction_stage_qc_commit', {
      ...args(),
      p_upload: null,
    });
    expect(mock.put).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'recovery performs a pure original receipt read even for upload mode %s',
    async (upload) => {
      command = qcCommand(upload);
      mock.rpc.mockResolvedValue({
        data: qcDatabaseReceipt(command),
        error: null,
      });
      expect(
        await deliverProjectQc(command, qcSubmission, null, true),
      ).toMatchObject({ ok: true });
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'construction_stage_qc_receipt_read',
        args(),
      );
      expect(mock.evidence).not.toHaveBeenCalled();
      expect(mock.verifier).not.toHaveBeenCalled();
      expect(mock.put).not.toHaveBeenCalled();
    },
  );
  it.each([null, {}, { saved: true }])(
    'unknown recovery never prepares or dispatches %#',
    async (data) => {
      command = qcCommand(true);
      mock.rpc.mockResolvedValue({ data, error: null });
      expect(await lookupProjectStageQc(command, qcSubmission)).toMatchObject({
        ok: false,
      });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.put).not.toHaveBeenCalled();
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );
  it.each([
    { organization_id: qcOther },
    { project_id: qcOther },
    { stage_id: qcOther },
    { index: 1 },
    { submission_id: qcOther },
    { photo_id: qcOther },
    { target: { ...qcTarget, version: 13 } },
    { values: { ...qcCommand().values, notes: 'Another finding' } },
    { rework_required: true },
    { accepted: true },
  ])('rejects a mismatching original acknowledgment %#', async (patch) => {
    mock.rpc.mockResolvedValue({
      data: { ...qcDatabaseReceipt(), ...patch },
      error: null,
    });
    expect(await submitProjectStageQc(command, qcSubmission)).toMatchObject({
      ok: false,
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.evidence).not.toHaveBeenCalled();
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it('registers exact PostgreSQL bytes with the finding in one atomic command', async () => {
    command = qcCommand(true);
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: true });
    expect(mock.rpc).toHaveBeenLastCalledWith('construction_stage_qc_commit', {
      ...args(),
      p_upload: {
        storage: 'postgres',
        uploadId: qcOther,
        base64: qcBytes.toString('base64'),
      },
    });
    expect(mock.verifier).not.toHaveBeenCalled();
    expect(mock.put).not.toHaveBeenCalled();
  });
  it('proves a submission-bound R2 upload before atomic registration and never discards it', async () => {
    command = qcCommand(true);
    mock.configured.mockReturnValue(true);
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: true });
    expect(mock.put).toHaveBeenCalledExactlyOnceWith(
      'site/' + qcOrg + '/' + qcProject + '/' + qcOther,
      qcBytes,
      qcUpload.mime,
    );
    expect(mock.proof).toHaveBeenCalledExactlyOnceWith({
      organizationId: qcOrg,
      projectId: qcProject,
      actorId: qcActor,
      submissionId: qcSubmission,
      uploadId: qcOther,
      descriptor: qcUpload,
    });
    expect(mock.rpc).toHaveBeenLastCalledWith('construction_stage_qc_commit', {
      ...args(),
      p_upload: { storage: 'r2', uploadId: qcOther },
    });
    expect(mock.verifier.mock.invocationCallOrder[0]).toBeLessThan(
      mock.put.mock.invocationCallOrder[0]!,
    );
    expect(mock.proof.mock.invocationCallOrder[0]).toBeGreaterThan(
      mock.put.mock.invocationCallOrder[0]!,
    );
    expect(mock.discard).not.toHaveBeenCalled();
  });
  it.each(['prepare', 'put', 'proof', 'commit'])(
    'holds original upload across uncertainty at %s without replay or deletion',
    async (point) => {
      command = qcCommand(true);
      mock.configured.mockReturnValue(true);
      if (point === 'put')
        mock.put.mockRejectedValue(new Error('Uncertain PUT/HEAD'));
      else if (point === 'proof')
        mock.proof.mockRejectedValue(new Error('Proof response lost'));
      else {
        const original = mock.rpc.getMockImplementation()!;
        mock.rpc.mockImplementation((name, ...rest) =>
          name ===
          (point === 'prepare'
            ? 'construction_stage_qc_upload_prepare'
            : 'construction_stage_qc_commit')
            ? Promise.reject(new Error('Reply lost'))
            : original(name, ...rest),
        );
      }
      expect(
        await deliverProjectQc(command, qcSubmission, qcFile()),
      ).toMatchObject({ ok: false });
      expect(
        mock.rpc.mock.calls.filter(
          ([name]) => name === 'construction_stage_qc_commit',
        ),
      ).toHaveLength(point === 'commit' ? 1 : 0);
      expect(mock.put.mock.calls.length).toBeLessThanOrEqual(1);
      expect(mock.discard).not.toHaveBeenCalled();
    },
  );
  it('requires trusted verification configuration before any stable object PUT', async () => {
    command = qcCommand(true);
    mock.configured.mockReturnValue(true);
    mock.verifier.mockImplementation(() => {
      throw new Error('Missing verifier');
    });
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: false });
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.rpc.mock.calls.at(-1)?.[0]).toBe(
      'construction_stage_qc_upload_prepare',
    );
  });
  it.each(['name', 'mime', 'length', 'bytes'])(
    'rejects changed upload %s before preparation',
    async (part) => {
      command = qcCommand(true);
      const file = new File(
        [
          part === 'length'
            ? qcBytes.subarray(0, 4)
            : part === 'bytes'
              ? Buffer.from('89504e470d0a1a09', 'hex')
              : qcBytes,
        ],
        part === 'name' ? 'other.png' : qcUpload.filename,
        { type: part === 'mime' ? 'image/jpeg' : qcUpload.mime },
      );
      expect(await deliverProjectQc(command, qcSubmission, file)).toMatchObject(
        { ok: false },
      );
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.put).not.toHaveBeenCalled();
    },
  );
  it('recovers a receipt accepted between lookup and preparation without another upload', async () => {
    command = qcCommand(true);
    mock.configured.mockReturnValue(true);
    mock.rpc.mockImplementation(async (name) => ({
      error: null,
      data:
        name === 'construction_stage_qc_receipt_read'
          ? null
          : { receipt: qcDatabaseReceipt(command) },
    }));
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: true });
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      'construction_stage_qc_receipt_read',
      'construction_stage_qc_upload_prepare',
    ]);
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.verifier).not.toHaveBeenCalled();
  });
  it('honors the original PostgreSQL preparation after the server enables R2', async () => {
    command = qcCommand(true);
    mock.configured.mockReturnValue(true);
    const original = mock.rpc.getMockImplementation()!;
    mock.rpc.mockImplementation(async (name, ...rest) => {
      const result = await original(name, ...rest);
      return name === 'construction_stage_qc_upload_prepare'
        ? { ...result, data: { ...result.data, storage: 'postgres' } }
        : result;
    });
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: true });
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.verifier).not.toHaveBeenCalled();
    expect(mock.rpc).toHaveBeenLastCalledWith('construction_stage_qc_commit', {
      ...args(),
      p_upload: {
        storage: 'postgres',
        uploadId: qcOther,
        base64: qcBytes.toString('base64'),
      },
    });
  });
  it('holds uncertain original receipt reads before any dispatch or file operation', async () => {
    command = qcCommand(true);
    mock.rpc.mockRejectedValue(new Error('Receipt response lost'));
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: false });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.verifier).not.toHaveBeenCalled();
  });
  it('never registers a finding after evidence identity verification fails', async () => {
    mock.evidence.mockRejectedValue(new Error('Photo identity changed'));
    expect(await deliverProjectQc(command, qcSubmission)).toMatchObject({
      ok: false,
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.discard).not.toHaveBeenCalled();
  });
  it('accepts committed evidence even if cache invalidation throws', async () => {
    mock.revalidate.mockImplementation(() => {
      throw Error('Cache failed');
    });
    expect(await submitProjectStageQc(command, qcSubmission)).toMatchObject({
      ok: true,
    });
    expect(mock.discard).not.toHaveBeenCalled();
  });
  it('rejects malformed API channel combinations before obtaining authority', async () => {
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile(), true),
    ).toMatchObject({ ok: false });
    expect(
      await deliverProjectQc(command, qcSubmission, qcFile()),
    ).toMatchObject({ ok: false });
    expect(await deliverProjectQc(qcCommand(true), qcSubmission)).toMatchObject(
      { ok: false },
    );
    expect(await deliverProjectQc(command, 'bad')).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
  });
});
