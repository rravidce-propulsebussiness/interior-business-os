import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as R2 from './[id]/site/r2-media';
import type { Database, SupabaseClient } from '@business-os/database';
import type {
  ProjectStageQcPhoto,
  ProjectStageQcUpload,
} from './project-stage-qc-types';
const mock = vi.hoisted(() => ({
  clientRpc: vi.fn(),
  trusted: vi.fn(),
  trustedRpc: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createProjectQcVerificationDatabase: mock.trusted,
}));
vi.mock('./[id]/site/r2-media', async (original) => ({
  ...(await original<typeof R2>()),
  r2MediaGet: mock.get,
  r2MediaDelete: mock.remove,
}));
import {
  createProjectStageQcUploadVerifier,
  verifyProjectStageQcEvidence,
} from './[id]/site/qc-evidence';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const actor = '33333333-3333-4333-8333-333333333333';
const media = '44444444-4444-4444-8444-444444444444';
const other = '55555555-5555-4555-8555-555555555555';
const bytes = Buffer.from([255, 216, 255, 217]);
const photo = (): ProjectStageQcPhoto => ({
  mediaId: media,
  generation: other,
  version: 4,
  filename: 'Original inspection.jpg',
  mime: 'image/jpeg',
  byteSize: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});
const descriptor = (): ProjectStageQcUpload => {
  const { filename, mime, byteSize, sha256 } = photo();
  return { kind: 'upload', filename, mime, byteSize, sha256 };
};
const binding = () => ({
  organizationId: org,
  projectId: project,
  actorId: actor,
  submissionId: media,
  uploadId: other,
  descriptor: descriptor(),
});
const client = { rpc: mock.clientRpc } as unknown as SupabaseClient<Database>;
const key = `site/${org}/${project}/${media}`;
const photoReceipt = () => ({
  verified: true,
  organization_id: org,
  project_id: project,
  actor_id: actor,
  photo: photo(),
});
const uploadReceipt = () => ({
  verified: true,
  organization_id: org,
  project_id: project,
  actor_id: actor,
  submission_id: media,
  upload_id: other,
  descriptor: descriptor(),
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-server-only-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  mock.trusted.mockReturnValue({ rpc: mock.trustedRpc });
  mock.clientRpc.mockResolvedValue({
    data: { photo: photo(), r2_key: key },
    error: null,
  });
  mock.trustedRpc.mockResolvedValue({ data: photoReceipt(), error: null });
  mock.get.mockResolvedValue(bytes);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('server-verified existing project inspection evidence', () => {
  it('first authorizes the current media context, verifies exact R2 bytes, then marks the exact identity through the private server client', async () => {
    expect(
      await verifyProjectStageQcEvidence(
        client,
        org,
        project,
        actor,
        media,
        photo(),
      ),
    ).toEqual(photo());
    expect(mock.clientRpc).toHaveBeenCalledExactlyOnceWith(
      'construction_stage_qc_photo_context',
      { p_org: org, p_project: project, p_media: media },
    );
    expect(mock.get).toHaveBeenCalledExactlyOnceWith(key);
    expect(mock.trustedRpc).toHaveBeenCalledExactlyOnceWith(
      'construction_stage_qc_photo_verified',
      {
        p_org: org,
        p_project: project,
        p_actor: actor,
        p_media: media,
        p_generation: other,
        p_version: 4,
        p_descriptor: photo(),
      },
    );
    expect(mock.clientRpc.mock.invocationCallOrder[0]).toBeLessThan(
      mock.get.mock.invocationCallOrder[0]!,
    );
    expect(mock.get.mock.invocationCallOrder[0]).toBeLessThan(
      mock.trustedRpc.mock.invocationCallOrder[0]!,
    );
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it('keeps PostgreSQL byte evidence usable without any privileged credential or object storage call', async () => {
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    mock.clientRpc.mockResolvedValue({
      data: { photo: photo(), r2_key: null },
      error: null,
    });
    expect(
      await verifyProjectStageQcEvidence(
        client,
        org,
        project,
        actor,
        media,
        photo(),
      ),
    ).toEqual(photo());
    expect(mock.trusted).not.toHaveBeenCalled();
    expect(mock.get).not.toHaveBeenCalled();
  });
  it('does not read private objects or construct elevated authority when the current actor cannot read the project media', async () => {
    mock.clientRpc.mockResolvedValue({
      data: null,
      error: { message: 'Current project access denied' },
    });
    await expect(
      verifyProjectStageQcEvidence(client, org, project, actor, media),
    ).rejects.toThrow(/access denied/);
    expect(mock.trusted).not.toHaveBeenCalled();
    expect(mock.get).not.toHaveBeenCalled();
  });
  it('fails before object retrieval when the existing trusted verification credential is absent', async () => {
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    await expect(
      verifyProjectStageQcEvidence(client, org, project, actor, media),
    ).rejects.toThrow(/not configured/);
    expect(mock.trusted).not.toHaveBeenCalled();
    expect(mock.get).not.toHaveBeenCalled();
  });
  it.each([
    { mediaId: other },
    { generation: media },
    { version: 5 },
    { filename: 'Changed inspection.jpg' },
    { mime: 'image/png' },
    { byteSize: 5 },
    { sha256: 'a'.repeat(64) },
  ])(
    'refuses a changed reviewed photo descriptor before object access %#',
    async (patch) => {
      await expect(
        verifyProjectStageQcEvidence(client, org, project, actor, media, {
          ...photo(),
          ...patch,
        } as ProjectStageQcPhoto),
      ).rejects.toThrow();
      expect(mock.get).not.toHaveBeenCalled();
      expect(mock.trusted).not.toHaveBeenCalled();
    },
  );
  it.each([
    `site/${other}/${project}/${media}`,
    `site/${org}/${other}/${media}`,
    `site/${org}/${project}/../private`,
    `payment-proof/${org}/${project}/${media}`,
    `site/${org}/${project}/${media}/extra`,
  ])(
    'does not retrieve an unrelated or malformed object key %s',
    async (r2_key) => {
      mock.clientRpc.mockResolvedValue({
        data: { photo: photo(), r2_key },
        error: null,
      });
      await expect(
        verifyProjectStageQcEvidence(client, org, project, actor, media),
      ).rejects.toThrow(/key/);
      expect(mock.get).not.toHaveBeenCalled();
      expect(mock.trustedRpc).not.toHaveBeenCalled();
    },
  );
  it.each([null, Buffer.from([255, 216]), Buffer.from([255, 216, 255, 218])])(
    'holds missing, incomplete or different bytes without deleting evidence %#',
    async (stored) => {
      mock.get.mockResolvedValue(stored);
      await expect(
        verifyProjectStageQcEvidence(client, org, project, actor, media),
      ).rejects.toThrow(/bytes could not be verified/);
      expect(mock.trustedRpc).not.toHaveBeenCalled();
      expect(mock.remove).not.toHaveBeenCalled();
    },
  );
  it('does not attest bytes with a conflicting MIME even when size and stored hash match', async () => {
    mock.clientRpc.mockResolvedValue({
      data: { photo: { ...photo(), mime: 'image/png' }, r2_key: key },
      error: null,
    });
    await expect(
      verifyProjectStageQcEvidence(client, org, project, actor, media),
    ).rejects.toThrow(/content does not match/);
    expect(mock.trustedRpc).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it('retains the original object after an uncertain GET or trusted marker response', async () => {
    mock.get.mockRejectedValueOnce(Error('Object retrieval uncertain'));
    await expect(
      verifyProjectStageQcEvidence(client, org, project, actor, media),
    ).rejects.toThrow(/uncertain/);
    mock.trustedRpc.mockRejectedValueOnce(
      Error('Verification committed but response lost'),
    );
    await expect(
      verifyProjectStageQcEvidence(client, org, project, actor, media),
    ).rejects.toThrow(/response lost/);
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it.each([
    { verified: false },
    { organization_id: other },
    { project_id: other },
    { actor_id: other },
    { photo: { ...photo(), version: 5 } },
  ])(
    'refuses a mismatched trusted verification acknowledgment %#',
    async (patch) => {
      mock.trustedRpc.mockResolvedValue({
        data: { ...photoReceipt(), ...patch },
        error: null,
      });
      await expect(
        verifyProjectStageQcEvidence(client, org, project, actor, media),
      ).rejects.toThrow(/identity was not confirmed/);
      expect(mock.remove).not.toHaveBeenCalled();
    },
  );
});

describe('submission-bound upload verification authority', () => {
  it('requires the server credential at factory construction before any caller can start its PUT', () => {
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    expect(() => createProjectStageQcUploadVerifier()).toThrow(
      /not configured/,
    );
    expect(mock.trusted).not.toHaveBeenCalled();
  });
  it('binds the exact verified original upload to current actor and submission without returning the privileged client', async () => {
    mock.trustedRpc.mockResolvedValue({ data: uploadReceipt(), error: null });
    const verifier = createProjectStageQcUploadVerifier();
    expect(Object.keys(verifier)).toEqual(['verifyUpload']);
    await verifier.verifyUpload(binding());
    expect(mock.trustedRpc).toHaveBeenCalledExactlyOnceWith(
      'construction_stage_qc_upload_verified',
      {
        p_org: org,
        p_project: project,
        p_actor: actor,
        p_submission: media,
        p_upload: other,
        p_descriptor: descriptor(),
      },
    );
    expect(mock.get).not.toHaveBeenCalled();
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it.each([
    { verified: false },
    { actor_id: other },
    { submission_id: other },
    { upload_id: media },
    { descriptor: { ...descriptor(), sha256: 'a'.repeat(64) } },
  ])('holds an incorrect original upload acknowledgment %#', async (patch) => {
    mock.trustedRpc.mockResolvedValue({
      data: { ...uploadReceipt(), ...patch },
      error: null,
    });
    await expect(
      createProjectStageQcUploadVerifier().verifyUpload(binding()),
    ).rejects.toThrow(/proof was not confirmed/);
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it('rejects malformed caller binding before invoking trusted verification', async () => {
    await expect(
      createProjectStageQcUploadVerifier().verifyUpload({
        ...binding(),
        actorId: 'different-user',
      }),
    ).rejects.toThrow();
    expect(mock.trustedRpc).not.toHaveBeenCalled();
  });
});
