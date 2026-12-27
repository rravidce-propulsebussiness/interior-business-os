import 'server-only';

import { z } from 'zod';
import { createProjectQcVerificationDatabase } from '@business-os/database/server';
import type { Database, SupabaseClient } from '@business-os/database';
import {
  projectStageQcPhotoSchema,
  projectStageQcUploadSchema,
} from '../../project-stage-qc-schema';
import { sameProjectStageQcPhoto } from '../../project-stage-qc-model';
import type {
  ProjectStageQcPhoto,
  ProjectStageQcUpload,
} from '../../project-stage-qc-types';
import { r2MediaGet, r2MediaHash, validateR2MediaBytes } from './r2-media';

type Client = Pick<SupabaseClient<Database>, 'rpc'>;
const uuid = z.uuid();
const identitySchema = z
  .object({ organizationId: uuid, projectId: uuid, actorId: uuid })
  .strict();
const photoContextSchema = z
  .object({ photo: projectStageQcPhotoSchema, r2_key: z.string().nullable() })
  .strict();
const photoReceiptSchema = z
  .object({
    verified: z.literal(true),
    organization_id: uuid,
    project_id: uuid,
    actor_id: uuid,
    photo: projectStageQcPhotoSchema,
  })
  .strict();
const uploadBindingSchema = identitySchema
  .extend({
    submissionId: uuid,
    uploadId: uuid,
    descriptor: projectStageQcUploadSchema,
  })
  .strict();
const uploadReceiptSchema = z
  .object({
    verified: z.literal(true),
    organization_id: uuid,
    project_id: uuid,
    actor_id: uuid,
    submission_id: uuid,
    upload_id: uuid,
    descriptor: projectStageQcUploadSchema,
  })
  .strict();
export type ProjectStageQcUploadBinding = z.infer<typeof uploadBindingSchema>;

function trustedVerifier() {
  if (
    !process.env.SUPABASE_SECRET_KEY?.trim() &&
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  )
    throw Error(
      'Verified inspection photo storage is not configured on the server. Keep the saved finding for review.',
    );
  // Narrow server-only service client: no session persistence, browser
  // credentials, or actor impersonation. SQL exposes only the narrow marker.
  return createProjectQcVerificationDatabase();
}
function sameUpload(a: ProjectStageQcUpload, b: ProjectStageQcUpload) {
  return (
    a.kind === b.kind &&
    a.filename === b.filename &&
    a.mime === b.mime &&
    a.byteSize === b.byteSize &&
    a.sha256 === b.sha256
  );
}

/** Context is read using the authenticated caller before privileged proof is
 * considered. The marker only binds bytes that the server actually verified. */
export async function verifyProjectStageQcEvidence(
  client: Client,
  organizationId: string,
  projectId: string,
  actorId: string,
  mediaId: string,
  expected?: ProjectStageQcPhoto,
): Promise<ProjectStageQcPhoto> {
  const identity = identitySchema.parse({ organizationId, projectId, actorId });
  const media = uuid.parse(mediaId);
  const reviewed =
    expected === undefined
      ? undefined
      : projectStageQcPhotoSchema.parse(expected);
  if (reviewed && reviewed.mediaId !== media)
    throw Error(
      'The selected inspection photograph belongs to another media source.',
    );
  const { data, error } = await client.rpc(
    'construction_stage_qc_photo_context',
    {
      p_org: identity.organizationId,
      p_project: identity.projectId,
      p_media: media,
    },
  );
  if (error)
    throw Error(
      error.message ||
        'Current inspection photo access could not be confirmed.',
    );
  const context = photoContextSchema.safeParse(data);
  if (
    !context.success ||
    context.data.photo.mediaId !== media ||
    (reviewed && !sameProjectStageQcPhoto(reviewed, context.data.photo))
  )
    throw Error(
      'The selected inspection photograph changed. Review the original and current evidence.',
    );
  const { photo, r2_key: key } = context.data;
  if (key === null) return photo;
  const prefix =
    'site/' + identity.organizationId + '/' + identity.projectId + '/';
  if (
    !key.startsWith(prefix) ||
    !uuid.safeParse(key.slice(prefix.length)).success ||
    key !== prefix + key.slice(prefix.length).toLowerCase()
  )
    throw Error(
      'The private inspection photograph key does not match this project.',
    );
  const verifier = trustedVerifier();
  const bytes = await r2MediaGet(key);
  if (
    !bytes ||
    bytes.length !== photo.byteSize ||
    r2MediaHash(bytes) !== photo.sha256
  )
    throw Error(
      'The original inspection photograph bytes could not be verified. Keep its saved copy for review.',
    );
  validateR2MediaBytes(bytes, photo.mime);
  const proof = await verifier.rpc('construction_stage_qc_photo_verified', {
    p_org: identity.organizationId,
    p_project: identity.projectId,
    p_actor: identity.actorId,
    p_media: photo.mediaId,
    p_generation: photo.generation,
    p_version: photo.version,
    p_descriptor: photo,
  });
  const receipt = photoReceiptSchema.safeParse(proof.data);
  if (
    proof.error ||
    !receipt.success ||
    receipt.data.organization_id !== identity.organizationId ||
    receipt.data.project_id !== identity.projectId ||
    receipt.data.actor_id !== identity.actorId ||
    !sameProjectStageQcPhoto(receipt.data.photo, photo)
  )
    throw Error(
      'The verified inspection photo identity was not confirmed. Keep the original evidence for review.',
    );
  return photo;
}

/** Construct before any stable-key PUT so absent service verification never
 * leaves an upload that the current server cannot prove. No object is deleted. */
export function createProjectStageQcUploadVerifier() {
  const client = trustedVerifier();
  return {
    verifyUpload: async (
      binding: ProjectStageQcUploadBinding,
    ): Promise<void> => {
      const pinned = uploadBindingSchema.parse(binding);
      const { data, error } = await client.rpc(
        'construction_stage_qc_upload_verified',
        {
          p_org: pinned.organizationId,
          p_project: pinned.projectId,
          p_actor: pinned.actorId,
          p_submission: pinned.submissionId,
          p_upload: pinned.uploadId,
          p_descriptor: pinned.descriptor,
        },
      );
      const receipt = uploadReceiptSchema.safeParse(data);
      if (
        error ||
        !receipt.success ||
        receipt.data.organization_id !== pinned.organizationId ||
        receipt.data.project_id !== pinned.projectId ||
        receipt.data.actor_id !== pinned.actorId ||
        receipt.data.submission_id !== pinned.submissionId ||
        receipt.data.upload_id !== pinned.uploadId ||
        !sameUpload(receipt.data.descriptor, pinned.descriptor)
      )
        throw Error(
          'The original inspection upload proof was not confirmed. Its retained object must stay available for review.',
        );
    },
  };
}
