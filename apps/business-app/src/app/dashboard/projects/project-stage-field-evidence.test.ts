import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  projectId,
  organizationId,
  submissionId,
  other,
  upload,
} from './project-stage-field.test-fixtures';
const mock = vi.hoisted(() => ({ factory: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createProjectQcVerificationDatabase: mock.factory,
}));
import { createProjectStageFieldUploadVerifier } from './[id]/site/field-evidence';
const binding = {
  organizationId,
  projectId,
  actorId: other,
  submissionId,
  uploadId: other,
  descriptor: upload,
};
const proof = () => ({
  verified: true,
  organization_id: organizationId,
  project_id: projectId,
  actor_id: other,
  submission_id: submissionId,
  upload_id: other,
  descriptor: upload,
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-server-only-secret');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  mock.factory.mockReturnValue({ rpc: mock.rpc });
  mock.rpc.mockResolvedValue({ error: null, data: proof() });
});
afterEach(() => vi.unstubAllEnvs());
describe('server-only exact field upload proof', () => {
  it('requires configured server credentials before constructing a trusted client', () => {
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    expect(() => createProjectStageFieldUploadVerifier()).toThrow(
      /not configured/,
    );
    expect(mock.factory).not.toHaveBeenCalled();
  });
  it('binds every private proof coordinate and complete original descriptor', async () => {
    await createProjectStageFieldUploadVerifier().verifyUpload(binding);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_stage_field_upload_verified',
      {
        p_org: organizationId,
        p_project: projectId,
        p_actor: other,
        p_submission: submissionId,
        p_upload: other,
        p_descriptor: upload,
      },
    );
  });
  it.each([
    { actor_id: projectId },
    { project_id: other },
    { organization_id: other },
    { submission_id: other },
    { upload_id: projectId },
    { descriptor: { ...upload, sha256: 'd'.repeat(64) } },
    { verified: false },
  ])('refuses a proof for another original binding %#', async (patch) => {
    mock.rpc.mockResolvedValue({ error: null, data: { ...proof(), ...patch } });
    await expect(
      createProjectStageFieldUploadVerifier().verifyUpload(binding),
    ).rejects.toThrow(/not confirmed/);
  });
  it('holds uncertain proof without any object deletion path', async () => {
    mock.rpc.mockResolvedValue({
      error: { message: 'reply uncertain' },
      data: proof(),
    });
    await expect(
      createProjectStageFieldUploadVerifier().verifyUpload(binding),
    ).rejects.toThrow(/retained object/);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects malformed caller binding before RPC', async () => {
    await expect(
      createProjectStageFieldUploadVerifier().verifyUpload({
        ...binding,
        actorId: 'not-an-id',
      }),
    ).rejects.toThrow();
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
