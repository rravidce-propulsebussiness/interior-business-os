'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import type { Json } from '@business-os/database';
import { uploadProjectSiteMedia } from './actions';

type Result = { saved: boolean; message: string; id?: string; late?: boolean };
const uuid = z.uuid();
const curingInput = z.record(z.string(), z.unknown());

async function context(projectId: string) {
  const services = await serverServices();
  await services.authorization.requireAuthenticatedUser();
  const org = await activeOrganization();
  if (!org) throw new Error('Select an active company');
  uuid.parse(projectId);
  return { client: services.client, org: org.organizationId };
}
const refresh = (id: string) => {
  for (const route of ['', '/timeline', '/labour'])
    revalidatePath('/dashboard/projects/' + id + route);
};
const message = (error: unknown, fallback: string) =>
  error instanceof z.ZodError
    ? (error.issues[0]?.message ?? fallback)
    : error instanceof Error
      ? error.message
      : fallback;

/** Records one scheduled curing round (one canonical site_gate record), then
 * attaches the photo. The record is saved first because watchmen may upload
 * curing photos only after logging their round. */
export async function recordCuringRound(
  projectId: string,
  form: FormData,
  submissionId?: string,
): Promise<Result> {
  try {
    const planId = uuid.parse(form.get('plan_id'));
    const roundAt = z.iso
      .datetime({ offset: true })
      .parse(form.get('round_at'));
    const remarks = z
      .string()
      .trim()
      .min(3, 'Add a short remark, e.g. "Slab ponded, hessian wet"')
      .max(1000)
      .parse(form.get('remarks'));
    const file = form.get('file');
    if (
      file instanceof File &&
      file.size > 0 &&
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    )
      throw new Error('Upload a JPEG, PNG or WebP photo');
    const submission =
      submissionId === undefined ? undefined : uuid.parse(submissionId);
    const { client, org } = await context(projectId);
    const payload = { plan_id: planId, round_at: roundAt, remarks };
    const recorded = submission
      ? await client.rpc('project_curing_commit', {
          p_org: org,
          p_project: projectId,
          p_action: 'round_record',
          p_input: payload,
          p_submission: submission,
        })
      : await client.rpc(
          'project_curing_command' as never,
          {
            p_org: org,
            p_project: projectId,
            p_action: 'round_record',
            p_input: payload,
          } as never,
        );
    if (recorded.error) throw new Error(recorded.error.message);
    const recordedBody = recorded.data as {
      id?: unknown;
      late?: unknown;
    } | null;
    const gateId = String(recordedBody?.id ?? '');
    const late =
      typeof recordedBody?.late === 'boolean' ? recordedBody.late : undefined;
    if (file instanceof File && file.size > 0 && gateId) {
      const media = new FormData();
      media.set('file', file);
      media.set('category', 'curing');
      media.set('caption', 'Curing round ' + roundAt.slice(0, 16));
      const uploaded = await uploadProjectSiteMedia(projectId, media);
      if (!uploaded.saved || !uploaded.mediaId) {
        refresh(projectId);
        return {
          saved: true,
          id: gateId,
          ...(late !== undefined ? { late } : {}),
          message: 'Round recorded, but the photo failed: ' + uploaded.message,
        };
      }
      const attached = await client.rpc(
        'project_curing_command' as never,
        {
          p_org: org,
          p_project: projectId,
          p_action: 'round_photo',
          p_input: { gate_id: gateId, photo_id: uploaded.mediaId },
        } as never,
      );
      if (attached.error) {
        refresh(projectId);
        return {
          saved: true,
          id: gateId,
          ...(late !== undefined ? { late } : {}),
          message:
            'Round recorded, but the photo could not be attached: ' +
            attached.error.message,
        };
      }
    }
    refresh(projectId);
    return {
      saved: true,
      ...(gateId ? { id: gateId } : {}),
      ...(late !== undefined ? { late } : {}),
      message: 'Curing round recorded.',
    };
  } catch (error) {
    return { saved: false, message: message(error, 'Unable to record curing') };
  }
}

/** Owner/manager approves a curing schedule taken from the project specification.
 * Every value is entered explicitly; there are no default durations. */
export async function createCuringPlan(
  projectId: string,
  form: FormData,
  submissionId?: string,
): Promise<Result> {
  try {
    const times = String(form.get('round_times') ?? '')
      .split(/[\s,]+/)
      .filter(Boolean);
    const input = z
      .object({
        stage_id: uuid,
        activity_index: z.coerce.number().int().min(0).max(1199).optional(),
        title: z.string().trim().min(3).max(160),
        spec_reference: z
          .string()
          .trim()
          .min(3, 'Cite the approved specification')
          .max(300),
        starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        grace_minutes: z.coerce.number().int().min(10).max(720),
        round_times: z
          .array(
            z
              .string()
              .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM round times'),
          )
          .min(1)
          .max(12),
      })
      .parse({
        stage_id: form.get('stage_id'),
        activity_index: form.get('activity_index') || undefined,
        title: form.get('title'),
        spec_reference: form.get('spec_reference'),
        starts_on: form.get('starts_on'),
        ends_on: form.get('ends_on'),
        grace_minutes: form.get('grace_minutes'),
        round_times: times,
      });
    const submission =
      submissionId === undefined ? undefined : uuid.parse(submissionId);
    const payload = { ...input, grace_minutes: String(input.grace_minutes) };
    const { client, org } = await context(projectId);
    const result = submission
      ? await client.rpc('project_curing_commit', {
          p_org: org,
          p_project: projectId,
          p_action: 'plan_create',
          p_input: payload,
          p_submission: submission,
        })
      : await client.rpc(
          'project_curing_command' as never,
          {
            p_org: org,
            p_project: projectId,
            p_action: 'plan_create',
            p_input: payload,
          } as never,
        );
    if (result.error) throw new Error(result.error.message);
    const id = String((result.data as { id?: unknown } | null)?.id ?? '');
    refresh(projectId);
    return {
      saved: true,
      ...(id ? { id } : {}),
      message: 'Curing schedule approved. Rounds now appear for the site team.',
    };
  } catch (error) {
    return {
      saved: false,
      message: message(error, 'Unable to save curing schedule'),
    };
  }
}

/** Read-only exact receipt lookup for an earlier curing submission. */
export async function lookupProjectCuringReceipt(
  projectId: string,
  action: 'plan_create' | 'plan_cancel' | 'round_record' | 'round_photo',
  input: unknown,
  submissionId: string,
): Promise<Result> {
  try {
    const parsedAction = z
      .enum(['plan_create', 'plan_cancel', 'round_record', 'round_photo'])
      .parse(action);
    const parsedInput = curingInput.parse(input);
    const submission = uuid.parse(submissionId);
    const { client, org } = await context(projectId);
    const { data, error } = await client.rpc('project_curing_receipt_read', {
      p_org: org,
      p_project: projectId,
      p_action: parsedAction,
      p_input: parsedInput as Json,
      p_submission: submission,
    });
    if (error) throw new Error(error.message);
    const body = data as { id?: unknown; late?: unknown } | null;
    if (!body || typeof body.id !== 'string')
      return { saved: false, message: 'No confirmed curing receipt found.' };
    return {
      saved: true,
      id: body.id,
      ...(typeof body.late === 'boolean' ? { late: body.late } : {}),
      message: 'Curing receipt confirmed.',
    };
  } catch (error) {
    return {
      saved: false,
      message: message(error, 'Unable to verify curing receipt'),
    };
  }
}

/**
 * Independent photo-only recovery for a curing round whose canonical
 * site_gate record is already saved. Never re-records the curing round.
 */
export async function attachCuringRoundPhoto(
  projectId: string,
  gateId: string,
  form: FormData,
): Promise<Result> {
  try {
    const validGateId = uuid.parse(gateId);
    const file = form.get('file');
    if (
      !(file instanceof File) ||
      file.size <= 0 ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    ) {
      throw new Error('Choose a JPEG, PNG or WebP photo to attach.');
    }
    const { client, org } = await context(projectId);
    const rawRoundAt = String(form.get('round_at') ?? '').slice(0, 16);
    const media = new FormData();
    media.set('file', file);
    media.set('category', 'curing');
    media.set(
      'caption',
      rawRoundAt ? 'Curing round ' + rawRoundAt : 'Curing round photo',
    );
    const uploaded = await uploadProjectSiteMedia(projectId, media);
    if (!uploaded.saved || !uploaded.mediaId) {
      return {
        saved: false,
        id: validGateId,
        message: 'Photo upload failed: ' + uploaded.message,
      };
    }
    const attached = await client.rpc(
      'project_curing_command' as never,
      {
        p_org: org,
        p_project: projectId,
        p_action: 'round_photo',
        p_input: { gate_id: validGateId, photo_id: uploaded.mediaId },
      } as never,
    );
    if (attached.error) {
      return {
        saved: false,
        id: validGateId,
        message:
          'Photo uploaded, but could not be attached: ' +
          attached.error.message,
      };
    }
    refresh(projectId);
    return {
      saved: true,
      id: validGateId,
      message: 'Curing round photo attached.',
    };
  } catch (error) {
    return {
      saved: false,
      message: message(error, 'Unable to attach curing photo'),
    };
  }
}
