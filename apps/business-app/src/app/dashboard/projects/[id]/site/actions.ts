'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { saveHostedProjectMaterialTransition } from './material-transition-actions';
import { newProjectMaterialTransitionForm } from '../../project-material-transition-schema';
import { evidenceStatementWasRejected } from './evidence-commit';
import {
  r2MediaEnabled,
  r2MediaKey,
  r2MediaHash,
  r2MediaPut,
  r2MediaDelete,
} from './r2-media';

const uuid = z.uuid();
const allowedActions = new Set([
  'initialize',
  'assign',
  'design_submit',
  'design_decide',
  'client_approve',
  'client_changes',
  'execution_start',
  'report_add',
  'material_add',
  'material_update',
  'check_add',
  'check_update',
  'gate_add',
  'handover',
]);
type Result = { saved: boolean; message: string; mediaId?: string };
const pathFor = (project: string) => '/dashboard/projects/' + project + '/site';

async function context(project: string) {
  uuid.parse(project);
  const s = await serverServices();
  await s.authorization.requireAuthenticatedUser();
  const org = await activeOrganization();
  if (!org) throw new Error('Select an active company');
  return { client: s.client, org: org.organizationId };
}

function fromForm(form: FormData) {
  const data: Record<string, string | boolean> = {};
  for (const [key, value] of form) {
    if (key === '$ACTION_ID' || key.startsWith('$ACTION_') || key === 'file')
      continue;
    if (typeof value !== 'string' || value.length > 6000)
      throw new Error('Invalid field length');
    if (!/^[a-z_]+$/.test(key)) throw new Error('Invalid field name');
    data[key] = value;
  }
  if ('active' in data) data.active = data.active === 'true';
  return data;
}

export async function saveProjectSite(
  project: string,
  operation: string,
  form: FormData,
): Promise<Result> {
  try {
    if (!allowedActions.has(operation))
      throw new Error('Unknown project action');
    const input = fromForm(form);
    if (operation === 'material_update') {
      const status = z.enum(['approved', 'rejected']).parse(input.status);
      const result = await saveHostedProjectMaterialTransition(
        project,
        uuid.parse(input.id),
        {
          ...newProjectMaterialTransitionForm(),
          action: status === 'approved' ? 'approve' : 'reject',
          decision_note: String(input.decision_note ?? ''),
        },
      );
      return result.ok
        ? { saved: true, message: 'Material decision and reason saved.' }
        : { saved: false, message: result.message };
    }
    const { client, org } = await context(project);
    // The approval reason is stored beside the existing decision.
    delete input.decision_note;
    const { data, error } = await client.rpc('project_site_command', {
      p_organization_id: org,
      p_project_id: project,
      p_action: operation,
      p_input: input,
    });
    if (error)
      throw new Error(
        error.code === '42501'
          ? 'This project role does not allow that action'
          : error.message.slice(0, 220),
      );
    if (operation === 'report_add') {
      const receipt = z
        .object({ id: uuid, action: z.literal('report_add') })
        .strict()
        .safeParse(data);
      if (!receipt.success)
        throw new Error(
          'The daily report was not confirmed. Review its history before trying again.',
        );
      try {
        revalidatePath(pathFor(project));
      } catch {
        /* The accepted report remains durable. */
      }
      return { saved: true, message: 'Daily report saved.' };
    }
    revalidatePath(pathFor(project));
    return { saved: true, message: 'Project record saved.' };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Unable to save project record',
    };
  }
}

const managerActions = new Set([
  'manager_update',
  'report_review',
  'material_quantity_correct',
]);

export async function saveProjectManagerUpdate(
  project: string,
  operation: string,
  form: FormData,
): Promise<Result> {
  try {
    if (!managerActions.has(operation))
      throw new Error('Unknown project manager action');
    const { client, org } = await context(project);
    const { error } = await client.rpc('project_site_manager_command', {
      p_organization_id: org,
      p_project_id: project,
      p_action: operation,
      p_input: fromForm(form),
    });
    if (error)
      throw new Error(
        error.code === '42501'
          ? 'Project manager access required'
          : error.message.slice(0, 220),
      );
    revalidatePath(pathFor(project));
    return {
      saved: true,
      message:
        operation === 'material_quantity_correct'
          ? 'Material quantity revised. Previous value kept in history.'
          : operation === 'report_review'
            ? 'Engineer report review recorded.'
            : 'Project manager update published.',
    };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Unable to save manager update',
    };
  }
}

/** Remove a photo this user just uploaded when the step it was evidence for
 * was refused. The database only discards fresh, unreferenced own uploads. */
export async function discardProjectSiteMedia(
  project: string,
  mediaId: string,
): Promise<void> {
  try {
    uuid.parse(mediaId);
    const { client, org } = await context(project);
    const { data, error } = await client.rpc(
      'project_site_media_discard' as never,
      { p_org: org, p_project: project, p_media: mediaId } as never,
    );
    if (error) return;
    const receipt = z
      .object({ discarded: z.literal(true), r2_key: z.string() })
      .safeParse(data);
    if (!receipt.success) return;
    const key = receipt.data.r2_key;
    if (key) await r2MediaDelete(key).catch(() => undefined);
  } catch {
    // Cleanup is best effort; the refusal message is what the user needs.
  }
}

export async function uploadProjectSiteMedia(
  project: string,
  form: FormData,
): Promise<Result> {
  try {
    const { client, org } = await context(project);
    const file = form.get('file');
    if (!(file instanceof File) || file.size < 1 || file.size > 8 * 1024 * 1024)
      throw new Error('Choose a photo, PDF or short MP4 up to 8 MB');
    if (
      ![
        'image/jpeg',
        'image/png',
        'image/webp',
        'video/mp4',
        'application/pdf',
      ].includes(file.type)
    )
      throw new Error('Unsupported file type');
    const category = String(form.get('category') ?? '');
    const caption = String(form.get('caption') ?? '');
    const filename = file.name
      .replace(/[\\/\x00-\x1f\x7f]/g, '_')
      .slice(0, 180);
    if (caption.length > 500) throw new Error('Caption too long');
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > 8 * 1024 * 1024) throw new Error('File too large');
    let mediaId: string;
    // R2 is opt-in until the private bucket, credentials and SQL are verified.
    // Legacy bytes remain in PostgreSQL during the safe migration.
    if (r2MediaEnabled()) {
      const key = r2MediaKey(org, project);
      await r2MediaPut(key, bytes, file.type);
      const response = await client.rpc(
        'project_site_media_put_r2' as never,
        {
          p_organization_id: org,
          p_project_id: project,
          p_category: category,
          p_filename: filename || 'media',
          p_mime: file.type,
          p_caption: caption,
          p_r2_key: key,
          p_byte_size: bytes.length,
          p_sha256: r2MediaHash(bytes),
        } as never,
      );
      if (response.error) {
        if (evidenceStatementWasRejected(response.error))
          await r2MediaDelete(key).catch(() => {
            console.error('[Business OS] R2 orphan cleanup failed');
          });
        throw new Error(response.error.message);
      }
      const receipt = uuid.safeParse(response.data);
      if (!receipt.success)
        throw new Error(
          'Upload was not confirmed. Review project media before trying again.',
        );
      mediaId = receipt.data;
    } else {
      const { data, error } = await client.rpc('project_site_media_put', {
        p_organization_id: org,
        p_project_id: project,
        p_category: category,
        p_filename: filename || 'media',
        p_mime: file.type,
        p_base64: bytes.toString('base64'),
        p_caption: caption,
      });
      if (error)
        throw new Error(
          error.code === '42501'
            ? 'Project media access denied'
            : error.message.slice(0, 220),
        );
      const receipt = uuid.safeParse(data);
      if (!receipt.success)
        throw new Error(
          'Upload was not confirmed. Review project media before trying again.',
        );
      mediaId = receipt.data;
    }
    // Both storage backends have committed at this point. Cache availability
    // must not turn that acknowledgment into a failure or delete R2 evidence.
    try {
      revalidatePath(pathFor(project));
    } catch {
      console.error('[Business OS] Project media saved; refresh pending');
    }
    return {
      saved: true,
      message: 'Media saved privately to this project.',
      mediaId,
    };
  } catch (error) {
    return {
      saved: false,
      message: error instanceof Error ? error.message : 'Upload failed',
    };
  }
}
