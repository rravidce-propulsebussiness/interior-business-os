import 'server-only';
import { z } from 'zod';
import { createProjectQcVerificationDatabase } from '@business-os/database/server';
import { projectStageQcUploadSchema } from '../../project-stage-qc-schema';
import { sameProjectStageQcEvidence } from '../../project-stage-qc-model';
const uuid = z.uuid();
const bindingSchema = z
  .object({
    organizationId: uuid,
    projectId: uuid,
    actorId: uuid,
    submissionId: uuid,
    uploadId: uuid,
    descriptor: projectStageQcUploadSchema,
  })
  .strict();
const receiptSchema = z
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
export type ProjectStageFieldUploadBinding = z.infer<typeof bindingSchema>;
/** This private service factory is constructed before a stable-key upload. It
 * attests verified bytes only; the human actor's canonical grants remain SQL's. */
export function createProjectStageFieldUploadVerifier() {
  if (
    !process.env.SUPABASE_SECRET_KEY?.trim() &&
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  )
    throw Error(
      'Verified field photo storage is not configured. Keep the saved work and evidence for review.',
    );
  const client = createProjectQcVerificationDatabase();
  return {
    verifyUpload: async (
      binding: ProjectStageFieldUploadBinding,
    ): Promise<void> => {
      const pinned = bindingSchema.parse(binding);
      const response = await client.rpc('project_stage_field_upload_verified', {
        p_org: pinned.organizationId,
        p_project: pinned.projectId,
        p_actor: pinned.actorId,
        p_submission: pinned.submissionId,
        p_upload: pinned.uploadId,
        p_descriptor: pinned.descriptor,
      });
      const parsed = receiptSchema.safeParse(response.data);
      if (
        response.error ||
        !parsed.success ||
        parsed.data.organization_id !== pinned.organizationId ||
        parsed.data.project_id !== pinned.projectId ||
        parsed.data.actor_id !== pinned.actorId ||
        parsed.data.submission_id !== pinned.submissionId ||
        parsed.data.upload_id !== pinned.uploadId ||
        !sameProjectStageQcEvidence(parsed.data.descriptor, pinned.descriptor)
      )
        throw Error(
          'The original field upload proof was not confirmed. Its retained object must remain available for review.',
        );
    },
  };
}
