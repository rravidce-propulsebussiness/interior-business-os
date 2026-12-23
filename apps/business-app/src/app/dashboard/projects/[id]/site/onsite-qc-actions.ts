'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { discardProjectSiteMedia, uploadProjectSiteMedia } from './actions';
import { evidenceStatementWasRejected } from './evidence-commit';
import {
  createProjectStageQcUploadVerifier,
  verifyProjectStageQcEvidence,
} from './qc-evidence';
import {
  r2MediaEnabled,
  r2MediaHash,
  r2MediaPutRetained,
  validateR2MediaBytes,
} from './r2-media';
import {
  projectStageQcCommandSchema,
  projectStageQcDatabaseReceiptSchema,
  projectStageQcTargetSchema,
  projectStageQcValuesSchema,
} from '../../project-stage-qc-schema';
import type {
  ProjectStageQcCommand,
  ProjectStageQcReceipt,
} from '../../project-stage-qc-types';

type Result = { saved: boolean; message: string };
const uuid = z.uuid();

/** A named project QC inspector records one on-site review. No project status is
 * manufactured here: database authorization owns every QC transition. */
export async function recordOnsiteStageQcItem(
  projectId: string,
  stageId: string,
  index: number,
  form: FormData,
): Promise<Result> {
  let uploadedPhoto = '';
  let commandAttempted = false;
  let commandRejected = false;
  let evidenceVerificationUncertain = false;
  let decision: 'passed' | 'failed';
  try {
    uuid.parse(projectId);
    uuid.parse(stageId);
    const checkIndex = z.number().int().min(0).max(999).parse(index);
    decision = z.enum(['passed', 'failed']).parse(form.get('decision'));
    const notes = z
      .string()
      .trim()
      .max(2000)
      .parse(String(form.get('notes') ?? ''));
    if (form.get('onsite') !== 'yes')
      throw new Error(
        'Confirm that you visited the project site and inspected this item.',
      );
    const file = form.get('file');
    let photoId = String(form.get('photo_id') ?? '').trim();
    if (photoId) uuid.parse(photoId);
    if (file instanceof File && file.size > 0) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw new Error('Attach a JPEG, PNG or WebP site-inspection photo.');
      const media = new FormData();
      media.set('file', file);
      media.set('category', 'inspection');
      media.set('caption', 'On-site QC ' + decision + ' inspection');
      const uploaded = await uploadProjectSiteMedia(projectId, media);
      if (!uploaded.saved || !uploaded.mediaId)
        throw new Error(uploaded.message || 'Inspection photo upload failed.');
      photoId = uploaded.mediaId;
      uploadedPhoto = uploaded.mediaId;
    }
    if (!photoId)
      throw new Error('QC Pass and Fail both require project photo evidence.');
    const services = await serverServices();
    const actor = await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Select an active company.');
    evidenceVerificationUncertain = true;
    await verifyProjectStageQcEvidence(
      services.client,
      org.organizationId,
      projectId,
      actor.id,
      photoId,
    );
    evidenceVerificationUncertain = false;
    commandAttempted = true;
    const { data, error } = await services.client.rpc(
      'construction_stage_qc_item_command' as never,
      {
        p_org: org.organizationId,
        p_project: projectId,
        p_stage: stageId,
        p_index: checkIndex,
        p_decision: decision,
        p_notes: notes,
        p_photo: photoId,
        p_visited: true,
      } as never,
    );
    if (error) {
      commandRejected = evidenceStatementWasRejected(error);
      throw new Error(error.message);
    }
    const receipt = z
      .object({
        saved: z.literal(true),
        review_id: uuid,
        decision: z.literal(decision),
        rework_required: z.literal(decision === 'failed'),
      })
      .safeParse(data);
    if (!receipt.success)
      throw new Error(
        'QC submission was not confirmed. Review inspection history before trying again.',
      );
  } catch (error) {
    if (
      uploadedPhoto &&
      !evidenceVerificationUncertain &&
      (!commandAttempted || commandRejected)
    )
      await discardProjectSiteMedia(projectId, uploadedPhoto);
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Unable to record on-site QC review.',
    };
  }

  // A refresh failure cannot undo an acknowledged review or discard the photo
  // referenced by its immutable finding. Uncertain delivery also retains it.
  try {
    for (const page of ['', '/timeline', '/checks', '/execution'])
      revalidatePath('/dashboard/projects/' + projectId + page);
  } catch {
    console.error('[Business OS] QC saved; project refresh pending');
  }
  return {
    saved: true,
    message:
      decision === 'failed'
        ? 'QC failed. This single item needs correction and the stage was reopened; all earlier findings are retained.'
        : 'QC passed for this item. Other QC items and final stage certification stay independent.',
  };
}

type RetainedQcResult = ProjectStageQcReceipt | { ok: false; message: string };
const preparedQcUploadSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    target: projectStageQcTargetSchema,
    values: projectStageQcValuesSchema,
    upload_id: uuid,
    storage: z.enum(['postgres', 'r2']),
  })
  .strict();

function confirmedQcReceipt(
  value: unknown,
  org: string,
  command: ProjectStageQcCommand,
  submission: string,
): ProjectStageQcReceipt {
  const parsed = projectStageQcDatabaseReceiptSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== org ||
    parsed.data.project_id !== command.projectId ||
    parsed.data.stage_id !== command.target.stageId ||
    parsed.data.index !== command.target.index ||
    parsed.data.submission_id !== submission ||
    JSON.stringify(parsed.data.target) !== JSON.stringify(command.target) ||
    JSON.stringify(parsed.data.values) !== JSON.stringify(command.values) ||
    parsed.data.rework_required !== (command.values.decision === 'failed') ||
    (command.values.photo.kind === 'existing' &&
      parsed.data.photo_id !== command.values.photo.mediaId)
  )
    throw new Error(
      'This exact on-site inspection could not be confirmed. Its saved copy remains held.',
    );
  return {
    ok: true,
    operation: 'stage_qc',
    projectId: command.projectId,
    stageId: command.target.stageId,
    index: command.target.index,
    submissionId: submission,
    reviewId: parsed.data.review_id,
    photoId: parsed.data.photo_id,
    target: command.target,
    values: command.values,
    reworkRequired: parsed.data.rework_required,
  };
}

async function retainedQcReceipt(
  input: unknown,
  submissionId: string,
  file: File | null,
  readOnly: boolean,
): Promise<RetainedQcResult> {
  try {
    const command = projectStageQcCommandSchema.parse(input);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    const actor = await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw new Error('Select an active company.');
    const org = active.organizationId;
    const args = {
      p_org: org,
      p_project: command.projectId,
      p_target: command.target,
      p_values: command.values,
      p_submission: submission,
    };
    // Recovery always performs only the actor-bound receipt read. It cannot
    // create an upload binding, fetch an object or dispatch the original again.
    const original = await services.client.rpc(
      'construction_stage_qc_receipt_read',
      args,
    );
    if (original.error) throw new Error(original.error.message);
    let receipt: ProjectStageQcReceipt;
    if (original.data !== null) {
      receipt = confirmedQcReceipt(original.data, org, command, submission);
    } else if (readOnly) {
      return {
        ok: false,
        message:
          'No receipt has been confirmed for this original inspection. Its saved finding and evidence remain held.',
      };
    } else {
      const evidence = command.values.photo;
      let upload:
        | { storage: 'postgres'; uploadId: string; base64: string }
        | { storage: 'r2'; uploadId: string }
        | null = null;
      if (evidence.kind === 'existing') {
        if (file !== null)
          throw new Error(
            'Existing inspection evidence cannot attach another file.',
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
          throw new Error(
            'Choose the exact original inspection file before sending this finding.',
          );
        const bytes = Buffer.from(await file.arrayBuffer());
        if (
          bytes.length !== evidence.byteSize ||
          r2MediaHash(bytes) !== evidence.sha256
        )
          throw new Error(
            'The inspection file no longer matches its original saved descriptor.',
          );
        validateR2MediaBytes(bytes, evidence.mime);
        const prepared = await services.client.rpc(
          'construction_stage_qc_upload_prepare',
          {
            ...args,
            p_storage: r2MediaEnabled() ? 'r2' : 'postgres',
          },
        );
        if (prepared.error) throw new Error(prepared.error.message);
        const recovered = z
          .object({ receipt: projectStageQcDatabaseReceiptSchema })
          .strict()
          .safeParse(prepared.data);
        if (recovered.success) {
          receipt = confirmedQcReceipt(
            recovered.data.receipt,
            org,
            command,
            submission,
          );
          return receipt;
        }
        const binding = preparedQcUploadSchema.safeParse(prepared.data);
        if (
          !binding.success ||
          binding.data.organization_id !== org ||
          binding.data.project_id !== command.projectId ||
          binding.data.submission_id !== submission ||
          JSON.stringify(binding.data.target) !==
            JSON.stringify(command.target) ||
          JSON.stringify(binding.data.values) !== JSON.stringify(command.values)
        )
          throw new Error(
            'The original inspection upload binding could not be confirmed. Its saved copy remains held.',
          );
        if (binding.data.storage === 'r2') {
          // Construct before PUT: a missing trusted verifier never uploads bytes.
          const verifier = createProjectStageQcUploadVerifier();
          const key =
            'site/' +
            org +
            '/' +
            command.projectId +
            '/' +
            binding.data.upload_id;
          await r2MediaPutRetained(key, bytes, evidence.mime);
          await verifier.verifyUpload({
            organizationId: org,
            projectId: command.projectId,
            actorId: actor.id,
            submissionId: submission,
            uploadId: binding.data.upload_id,
            descriptor: evidence,
          });
          upload = { storage: 'r2', uploadId: binding.data.upload_id };
        } else {
          upload = {
            storage: 'postgres',
            uploadId: binding.data.upload_id,
            base64: bytes.toString('base64'),
          };
        }
      }
      // Media registration, canonical QC, and the immutable original receipt
      // commit together. A lost response must retain every bound object.
      const committed = await services.client.rpc(
        'construction_stage_qc_commit',
        { ...args, p_upload: upload },
      );
      if (committed.error) throw new Error(committed.error.message);
      receipt = confirmedQcReceipt(committed.data, org, command, submission);
    }
    try {
      for (const suffix of ['', '/timeline', '/checks', '/execution'])
        revalidatePath('/dashboard/projects/' + command.projectId + suffix);
    } catch {
      // Cache refresh cannot turn a durable accepted finding into a failure.
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the exact stage item, on-site confirmation and inspection photo.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The original inspection could not be confirmed.',
    };
  }
}

export async function submitProjectStageQc(
  input: unknown,
  submissionId: string,
  file: File | null = null,
): Promise<RetainedQcResult> {
  return retainedQcReceipt(input, submissionId, file, false);
}
export async function lookupProjectStageQc(
  input: unknown,
  submissionId: string,
): Promise<RetainedQcResult> {
  return retainedQcReceipt(input, submissionId, null, true);
}
