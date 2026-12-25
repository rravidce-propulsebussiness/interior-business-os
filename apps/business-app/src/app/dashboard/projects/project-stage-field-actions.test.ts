import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  form,
  target,
  projectId,
  organizationId,
  submissionId,
  other,
  photo,
  upload,
  bytes,
  receipt,
} from './project-stage-field.test-fixtures';
const mock = vi.hoisted(() => ({
  services: vi.fn(),
  auth: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  refresh: vi.fn(),
  evidence: vi.fn(),
  configured: vi.fn(),
  verifier: vi.fn(),
  proof: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.refresh }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  activeOrganization: mock.active,
}));
vi.mock('./[id]/site/qc-evidence', () => ({
  verifyProjectStageQcEvidence: mock.evidence,
}));
vi.mock('./[id]/site/field-evidence', () => ({
  createProjectStageFieldUploadVerifier: mock.verifier,
}));
vi.mock('./[id]/site/r2-media', async (original) => ({
  ...(await original<object>()),
  r2MediaEnabled: mock.configured,
  r2MediaPutRetained: mock.put,
  r2MediaDelete: mock.remove,
}));
import {
  submitProjectStageField,
  lookupProjectStageField,
} from './[id]/site/field-actions';
import type {
  ProjectStageFieldCommand,
  ProjectStageFieldEvidence,
} from './project-stage-field-types';
let command: ProjectStageFieldCommand = {
  operation: 'stage_field',
  projectId,
  target,
  values: { ...form(), action: 'pause' },
};
const dbReceipt = () => ({
  organization_id: organizationId,
  project_id: projectId,
  stage_id: target.stageId,
  kind: target.kind,
  index: target.index,
  submission_id: submissionId,
  target: command.target,
  values: command.values,
  record_id: null,
  result_index: target.index,
  status: command.values.action === 'complete' ? 'completed' : 'on_hold',
  photo_id:
    command.values.action === 'complete'
      ? command.values.photo?.kind === 'existing'
        ? command.values.photo.mediaId
        : (command.target.photo?.mediaId ?? other)
      : (command.target.photo?.mediaId ?? null),
});
beforeEach(() => {
  vi.resetAllMocks();
  command = {
    operation: 'stage_field',
    projectId,
    target,
    values: { ...form(), action: 'pause' },
  };
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.auth },
  });
  mock.auth.mockResolvedValue({ id: other });
  mock.active.mockResolvedValue({ organizationId });
  mock.evidence.mockResolvedValue(photo);
  mock.configured.mockReturnValue(false);
  mock.verifier.mockReturnValue({ verifyUpload: mock.proof });
  mock.rpc.mockImplementation(async (name) => ({
    error: null,
    data:
      name === 'project_stage_field_receipt_read'
        ? null
        : name === 'project_stage_field_upload_prepare'
          ? {
              organization_id: organizationId,
              project_id: projectId,
              submission_id: submissionId,
              target: command.target,
              values: command.values,
              upload_id: other,
              storage: mock.configured() ? 'r2' : 'postgres',
            }
          : dbReceipt(),
  }));
});
const complete = (
  evidence: ProjectStageFieldEvidence | null = { kind: 'existing', ...photo },
) => {
  command = {
    ...command,
    values: {
      ...form(),
      action: 'complete',
      measurements: [],
      photo: evidence,
    },
  };
};
const file = () => new File([bytes], upload.filename, { type: upload.mime });
describe('canonical retained field server delivery', () => {
  it('passes every original raw value unchanged while invoking one exact canonical wrapper', async () => {
    const result = await submitProjectStageField(command, submissionId);
    expect(result).toEqual(receipt());
    expect(mock.rpc.mock.calls.map((c) => c[0])).toEqual([
      'project_stage_field_receipt_read',
      'project_stage_field_commit',
    ]);
    expect(mock.rpc.mock.calls[1]?.[1].p_values).toEqual(form());
    expect(mock.evidence).not.toHaveBeenCalled();
  });
  it('does not validate or upload irrelevant raw evidence for pause', async () => {
    command.values.photo = upload;
    const result = await submitProjectStageField(command, submissionId);
    expect(result.ok).toBe(true);
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.verifier).not.toHaveBeenCalled();
    expect(mock.rpc.mock.calls.map((c) => c[0])).not.toContain(
      'project_stage_field_upload_prepare',
    );
  });
  it('performs only lookup for an unknown original without uploading or dispatching', async () => {
    expect((await lookupProjectStageField(command, submissionId)).ok).toBe(
      false,
    );
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.put).not.toHaveBeenCalled();
  });
  it('recovers accepted original receipt with no current source or file dependency', async () => {
    mock.rpc.mockResolvedValue({ error: null, data: dbReceipt() });
    expect((await lookupProjectStageField(command, submissionId)).ok).toBe(
      true,
    );
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.evidence).not.toHaveBeenCalled();
  });
  it('keeps an acknowledged receipt when refresh fails', async () => {
    mock.refresh.mockImplementation(() => {
      throw Error('refresh unavailable');
    });
    expect((await submitProjectStageField(command, submissionId)).ok).toBe(
      true,
    );
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it.each([
    { kind: 'activity' },
    { status: 'completed' },
    { record_id: other },
    { result_index: 1 },
    { values: { ...form(), note: 'rewritten' } },
  ])('holds a mismatched original acknowledgment %j', async (patch) => {
    mock.rpc.mockResolvedValue({
      error: null,
      data: { ...dbReceipt(), ...patch },
    });
    expect((await lookupProjectStageField(command, submissionId)).ok).toBe(
      false,
    );
    expect(mock.refresh).not.toHaveBeenCalled();
  });
  it('verifies chosen existing evidence under authenticated actor and exact snapshot', async () => {
    complete();
    expect((await submitProjectStageField(command, submissionId)).ok).toBe(
      true,
    );
    expect(mock.evidence).toHaveBeenCalledWith(
      { rpc: mock.rpc },
      organizationId,
      projectId,
      other,
      photo.mediaId,
      photo,
    );
  });
  it('verifies only the bound fallback photo when complete has no new selection', async () => {
    complete();
    command.target = { ...target, photo };
    command.values.photo = null;
    expect((await submitProjectStageField(command, submissionId)).ok).toBe(
      true,
    );
    expect(mock.evidence).toHaveBeenCalledWith(
      { rpc: mock.rpc },
      organizationId,
      projectId,
      other,
      photo.mediaId,
      photo,
    );
  });
  it('holds chosen evidence on uncertain verification without dispatching or deleting it', async () => {
    complete();
    mock.evidence.mockRejectedValue(Error('Object read uncertain'));
    expect((await submitProjectStageField(command, submissionId)).ok).toBe(
      false,
    );
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it('sends exact PostgreSQL bytes only after immutable upload preparation', async () => {
    complete(upload);
    expect(
      (await submitProjectStageField(command, submissionId, file())).ok,
    ).toBe(true);
    expect(mock.rpc.mock.calls.map((c) => c[0])).toEqual([
      'project_stage_field_receipt_read',
      'project_stage_field_upload_prepare',
      'project_stage_field_commit',
    ]);
    expect(mock.rpc.mock.calls[2]?.[1].p_upload).toEqual({
      storage: 'postgres',
      uploadId: other,
      base64: bytes.toString('base64'),
    });
    expect(mock.put).not.toHaveBeenCalled();
  });
  it('constructs a trusted verifier before PUT and binds verified evidence to the authenticated actor', async () => {
    complete(upload);
    mock.configured.mockReturnValue(true);
    expect(
      (await submitProjectStageField(command, submissionId, file())).ok,
    ).toBe(true);
    expect(mock.verifier.mock.invocationCallOrder[0]).toBeLessThan(
      mock.put.mock.invocationCallOrder[0]!,
    );
    expect(mock.put).toHaveBeenCalledWith(
      `site/${organizationId}/${projectId}/${other}`,
      bytes,
      upload.mime,
    );
    expect(mock.proof).toHaveBeenCalledWith({
      organizationId,
      projectId,
      actorId: other,
      submissionId,
      uploadId: other,
      descriptor: upload,
    });
    expect(mock.rpc.mock.calls[2]?.[1].p_upload).toEqual({
      storage: 'r2',
      uploadId: other,
    });
  });
  it('refuses PUT before credentials are available', async () => {
    complete(upload);
    mock.configured.mockReturnValue(true);
    mock.verifier.mockImplementation(() => {
      throw Error('Trusted verification is not configured');
    });
    expect(
      (await submitProjectStageField(command, submissionId, file())).ok,
    ).toBe(false);
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.rpc.mock.calls.map((c) => c[0])).not.toContain(
      'project_stage_field_commit',
    );
  });
  it.each(['put', 'proof', 'commit'])(
    'never deletes stable evidence after uncertain %s',
    async (stage) => {
      complete(upload);
      mock.configured.mockReturnValue(true);
      if (stage === 'put')
        mock.put.mockRejectedValue(Error('HEAD unavailable'));
      if (stage === 'proof')
        mock.proof.mockRejectedValue(Error('Proof reply lost'));
      if (stage === 'commit')
        mock.rpc.mockImplementation(async (name) => ({
          error:
            name === 'project_stage_field_commit'
              ? { message: 'Commit reply lost' }
              : null,
          data:
            name === 'project_stage_field_receipt_read'
              ? null
              : name === 'project_stage_field_upload_prepare'
                ? {
                    organization_id: organizationId,
                    project_id: projectId,
                    submission_id: submissionId,
                    target: command.target,
                    values: command.values,
                    upload_id: other,
                    storage: 'r2',
                  }
                : null,
        }));
      expect(
        (await submitProjectStageField(command, submissionId, file())).ok,
      ).toBe(false);
      expect(mock.remove).not.toHaveBeenCalled();
      if (stage !== 'commit')
        expect(mock.rpc.mock.calls.map((c) => c[0])).not.toContain(
          'project_stage_field_commit',
        );
    },
  );
  it('recovers the original prepared upload receipt without reuploading accepted bytes', async () => {
    complete(upload);
    mock.rpc.mockImplementation(async (name) => ({
      error: null,
      data:
        name === 'project_stage_field_receipt_read'
          ? null
          : { receipt: dbReceipt() },
    }));
    expect(
      (await submitProjectStageField(command, submissionId, file())).ok,
    ).toBe(true);
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.proof).not.toHaveBeenCalled();
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
  it.each(['name', 'mime', 'size', 'hash'])(
    'holds a mismatched %s without preparing any upload',
    async (field) => {
      complete(upload);
      const bad =
        field === 'name'
          ? new File([bytes], 'changed.png', { type: upload.mime })
          : field === 'mime'
            ? new File([bytes], upload.filename, { type: 'image/jpeg' })
            : field === 'size'
              ? new File([bytes, bytes], upload.filename, { type: upload.mime })
              : new File([new Uint8Array(bytes.length)], upload.filename, {
                  type: upload.mime,
                });
      expect(
        (await submitProjectStageField(command, submissionId, bad)).ok,
      ).toBe(false);
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.put).not.toHaveBeenCalled();
    },
  );
  it('does not transmit a partial unused attachment for another action', async () => {
    command.values.photo = upload;
    expect(
      (await submitProjectStageField(command, submissionId, file())).ok,
    ).toBe(false);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.put).not.toHaveBeenCalled();
  });
  it('does not trust caller actor or scope additions', async () => {
    expect(
      (
        await submitProjectStageField(
          { ...command, actorId: other },
          submissionId,
        )
      ).ok,
    ).toBe(false);
    expect(mock.services).not.toHaveBeenCalled();
  });
  it('denies before writes when authentication fails', async () => {
    mock.auth.mockRejectedValue(Error('Session expired'));
    expect((await submitProjectStageField(command, submissionId)).ok).toBe(
      false,
    );
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('refuses a preparation that changes the retained source or chosen raw input', async () => {
    complete(upload);
    mock.rpc.mockImplementation(async (name) => ({
      error: null,
      data:
        name === 'project_stage_field_receipt_read'
          ? null
          : {
              organization_id: organizationId,
              project_id: projectId,
              submission_id: submissionId,
              target: { ...command.target, kind: 'activity' },
              values: command.values,
              upload_id: other,
              storage: 'r2',
            },
    }));
    expect(
      (await submitProjectStageField(command, submissionId, file())).ok,
    ).toBe(false);
    expect(mock.put).not.toHaveBeenCalled();
    expect(mock.proof).not.toHaveBeenCalled();
  });
});

it('authenticates exact old field lookup without applying the corrected minimum or dispatching', async () => {
  command.values.action = 'measure';
  command.values.measurements = [{ label: '😀', value: '1', unit: 'mm' }];
  expect((await submitProjectStageField(command, submissionId)).ok).toBe(false);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockResolvedValue({ data: null, error: null });
  expect((await lookupProjectStageField(command, submissionId)).ok).toBe(false);
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
    'project_stage_field_receipt_read',
    {
      p_org: organizationId,
      p_project: projectId,
      p_target: command.target,
      p_values: command.values,
      p_submission: submissionId,
    },
  );
  expect(mock.put).not.toHaveBeenCalled();
});
