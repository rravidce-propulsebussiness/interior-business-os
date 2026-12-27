'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import type { Json } from '@business-os/database';

const uuid = z.uuid();

const projectCommercialPayloadSchema = z.discriminatedUnion('action', [
  z
    .object({
      projectId: uuid,
      action: z.literal('advance_waive'),
      input: z
        .object({
          reason: z.string().trim().min(10).max(1000),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      projectId: uuid,
      action: z.literal('advance_proforma'),
      input: z
        .object({
          percent: z
            .number()
            .finite()
            .min(0.01)
            .max(100)
            .refine(
              (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
              'Use at most two decimal places',
            ),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      projectId: uuid,
      action: z.literal('quote_link'),
      input: z
        .object({
          lead_id: uuid,
          quotation_id: uuid,
          source_project_id: uuid,
        })
        .strict(),
    })
    .strict(),
]);

export type ProjectCommercialCommand = z.infer<
  typeof projectCommercialPayloadSchema
>;
export type ProjectCommercialReceiptResult = {
  ok: boolean;
  projectId?: string;
  action?: ProjectCommercialCommand['action'];
  submissionId?: string;
  receipt?: Json;
  message: string;
};

const refreshProject = (projectId: string) => {
  for (const suffix of [
    '',
    '/payments',
    '/milestones',
    '/documents',
    '/timeline',
    '/designs',
  ]) {
    revalidatePath('/dashboard/projects/' + projectId + suffix);
  }
  revalidatePath('/dashboard/quotations');
};

const failure = (
  error: unknown,
  fallback: string,
): ProjectCommercialReceiptResult => ({
  ok: false,
  message:
    error instanceof z.ZodError
      ? (error.issues[0]?.message ?? fallback)
      : error instanceof Error
        ? error.message.slice(0, 240)
        : fallback,
});

/**
 * Idempotent canonical commit for advance waiver, advance proforma invoice,
 * and saved quotation-to-lead linking. All authorization and state checks
 * remain on the canonical database writers.
 */
export async function commitProjectCommercial(
  command: unknown,
  submissionId: string,
): Promise<ProjectCommercialReceiptResult> {
  try {
    const parsed = projectCommercialPayloadSchema.parse(command);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const { data, error } = await services.client.rpc(
      'project_commercial_commit',
      {
        p_org: org.organizationId,
        p_project: parsed.projectId,
        p_action: parsed.action,
        p_input: parsed.input as Json,
        p_submission: submission,
      },
    );
    if (error) throw new Error(error.message);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Project commercial receipt was not confirmed.');
    }
    refreshProject(parsed.projectId);
    return {
      ok: true,
      projectId: parsed.projectId,
      action: parsed.action,
      submissionId: submission,
      receipt: data,
      message: 'Project commercial decision confirmed.',
    };
  } catch (error) {
    return failure(error, 'Project commercial operation failed.');
  }
}

/** Read-only exact receipt lookup for an earlier commercial project action. */
export async function lookupProjectCommercialReceipt(
  command: unknown,
  submissionId: string,
): Promise<ProjectCommercialReceiptResult> {
  try {
    const parsed = projectCommercialPayloadSchema.parse(command);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const { data, error } = await services.client.rpc(
      'project_commercial_receipt_read',
      {
        p_org: org.organizationId,
        p_project: parsed.projectId,
        p_action: parsed.action,
        p_input: parsed.input as Json,
        p_submission: submission,
      },
    );
    if (error) throw new Error(error.message);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {
        ok: false,
        message: 'No confirmed project commercial receipt found.',
      };
    }
    return {
      ok: true,
      projectId: parsed.projectId,
      action: parsed.action,
      submissionId: submission,
      receipt: data,
      message: 'Project commercial receipt confirmed.',
    };
  } catch (error) {
    return failure(error, 'Unable to verify project commercial receipt.');
  }
}
