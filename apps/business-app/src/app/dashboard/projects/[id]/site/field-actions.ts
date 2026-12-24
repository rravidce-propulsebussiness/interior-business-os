'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { verifyProjectStageQcEvidence } from './qc-evidence';
import { createProjectStageFieldUploadVerifier } from './field-evidence';
import {
  r2MediaEnabled,
  r2MediaHash,
  r2MediaPutRetained,
  validateR2MediaBytes,
} from './r2-media';
import {
  projectStageFieldCommandSchema,
  projectStageFieldOriginalSchema,
  projectStageFieldDatabaseReceiptSchema,
  projectStageFieldTargetSchema,
  projectStageFieldFormSchema,
  projectStageFieldActionSchema,
  projectStageFieldReceiptMatches,
  projectStageFieldUsesPhoto,
} from '../../project-stage-field-schema';
import type {
  ProjectStageFieldCommand,
  ProjectStageFieldReceipt,
  ProjectStageFieldEvidence,
} from '../../project-stage-field-types';
type Result = ProjectStageFieldReceipt | { ok: false; message: string };
const uuid = z.uuid();
const preparedSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    target: projectStageFieldTargetSchema,
    values: projectStageFieldFormSchema.extend({
      action: projectStageFieldActionSchema,
    }),
    upload_id: uuid,
    storage: z.enum(['postgres', 'r2']),
  })
  .strict();
function confirmedReceipt(
  value: unknown,
  org: string,
  command: ProjectStageFieldCommand,
  submission: string,
): ProjectStageFieldReceipt {
  const parsed = projectStageFieldDatabaseReceiptSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== org ||
    parsed.data.project_id !== command.projectId ||
    parsed.data.submission_id !== submission ||
    JSON.stringify(parsed.data.target) !== JSON.stringify(command.target) ||
    JSON.stringify(parsed.data.values) !== JSON.stringify(command.values)
  )
    throw Error(
      'This exact field command could not be confirmed. Its original saved work remains held.',
    );
  const receipt: ProjectStageFieldReceipt = {
    ok: true,
    operation: 'stage_field',
    projectId: command.projectId,
    stageId: parsed.data.stage_id,
    kind: parsed.data.kind,
    index: parsed.data.index,
    submissionId: submission,
    target: command.target,
    values: command.values,
    recordId: parsed.data.record_id,
    resultIndex: parsed.data.result_index,
    status: parsed.data.status,
    photoId: parsed.data.photo_id,
  };
  if (!projectStageFieldReceiptMatches(command, receipt))
    throw Error(
      'The field receipt does not match its original action, record and evidence. Keep the saved command for review.',
    );
  return receipt;
}
async function retainedField(
  input: unknown,
  submissionId: string,
  file: File | null,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = (
      readOnly
        ? projectStageFieldOriginalSchema
        : projectStageFieldCommandSchema
    ).parse(input);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    const actor = await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    const org = active.organizationId;
    const args = {
      p_org: org,
      p_project: command.projectId,
      p_target: command.target,
      p_values: command.values,
      p_submission: submission,
    };
    const original = await services.client.rpc(
      'project_stage_field_receipt_read',
      args,
    );
    if (original.error) throw Error(original.error.message);
    let receipt: ProjectStageFieldReceipt;
    if (original.data !== null)
      receipt = confirmedReceipt(original.data, org, command, submission);
    else if (readOnly)
      return {
        ok: false,
        message:
          'No receipt has been confirmed for this original field command. Its saved work and evidence remain held.',
      };
    else {
      let evidence: ProjectStageFieldEvidence | null = null;
      if (projectStageFieldUsesPhoto(command.target, command.values.action)) {
        evidence = command.values.photo;
        if (
          !evidence &&
          command.target.kind === 'work' &&
          command.values.action === 'complete' &&
          command.target.photo
        )
          evidence = { kind: 'existing', ...command.target.photo };
      }
      let upload:
        | { storage: 'postgres'; uploadId: string; base64: string }
        | { storage: 'r2'; uploadId: string }
        | null = null;
      if (!evidence) {
        if (file !== null)
          throw Error(
            'This field action does not consume an upload. Its unused photo choice stays on the phone.',
          );
      } else if (evidence.kind === 'existing') {
        if (file !== null)
          throw Error(
            'An existing field photograph cannot attach another file.',
          );
        const { kind, ...expected } = evidence;
        void kind;
        await verifyProjectStageQcEvidence(
          services.client,
          org,
          command.projectId,
          actor.id,
          evidence.mediaId,
          expected,
        );
      } else {
        if (
          !(file instanceof File) ||
          file.name !== evidence.filename ||
          file.type !== evidence.mime ||
          file.size !== evidence.byteSize
        )
          throw Error(
            'Choose the exact original field photograph before sending this work.',
          );
        const bytes = Buffer.from(await file.arrayBuffer());
        if (
          bytes.length !== evidence.byteSize ||
          r2MediaHash(bytes) !== evidence.sha256
        )
          throw Error(
            'The field photograph does not match its saved original descriptor.',
          );
        validateR2MediaBytes(bytes, evidence.mime);
        const prepared = await services.client.rpc(
          'project_stage_field_upload_prepare',
          { ...args, p_storage: r2MediaEnabled() ? 'r2' : 'postgres' },
        );
        if (prepared.error) throw Error(prepared.error.message);
        const recovered = z
          .object({ receipt: projectStageFieldDatabaseReceiptSchema })
          .strict()
          .safeParse(prepared.data);
        if (recovered.success)
          return confirmedReceipt(
            recovered.data.receipt,
            org,
            command,
            submission,
          );
        const binding = preparedSchema.safeParse(prepared.data);
        if (
          !binding.success ||
          binding.data.organization_id !== org ||
          binding.data.project_id !== command.projectId ||
          binding.data.submission_id !== submission ||
          JSON.stringify(binding.data.target) !==
            JSON.stringify(command.target) ||
          JSON.stringify(binding.data.values) !== JSON.stringify(command.values)
        )
          throw Error(
            'The original field upload binding could not be confirmed. Keep its saved copy for review.',
          );
        if (binding.data.storage === 'r2') {
          const verifier = createProjectStageFieldUploadVerifier();
          await r2MediaPutRetained(
            'site/' +
              org +
              '/' +
              command.projectId +
              '/' +
              binding.data.upload_id,
            bytes,
            evidence.mime,
          );
          await verifier.verifyUpload({
            organizationId: org,
            projectId: command.projectId,
            actorId: actor.id,
            submissionId: submission,
            uploadId: binding.data.upload_id,
            descriptor: evidence,
          });
          upload = { storage: 'r2', uploadId: binding.data.upload_id };
        } else
          upload = {
            storage: 'postgres',
            uploadId: binding.data.upload_id,
            base64: bytes.toString('base64'),
          };
      }
      const committed = await services.client.rpc(
        'project_stage_field_commit',
        { ...args, p_upload: upload },
      );
      if (committed.error) throw Error(committed.error.message);
      receipt = confirmedReceipt(committed.data, org, command, submission);
    }
    try {
      for (const suffix of ['', '/timeline', '/checks', '/execution'])
        revalidatePath('/dashboard/projects/' + command.projectId + suffix);
    } catch {
      /* Accepted evidence and exact receipt survive refresh failures. */
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the exact field item and selected action.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The original field work could not be confirmed.',
    };
  }
}
export async function submitProjectStageField(
  input: unknown,
  submissionId: string,
  file: File | null = null,
): Promise<Result> {
  return retainedField(input, submissionId, file, false);
}
export async function lookupProjectStageField(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return retainedField(input, submissionId, null, true);
}
