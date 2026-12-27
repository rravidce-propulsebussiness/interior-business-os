'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { serverServices, activeOrganization } from '@business-os/auth/server';
import {
  projectStageLifecycleCommandSchema,
  projectStageLifecycleDatabaseReceiptSchema,
  projectStageLifecycleResultStatus,
} from '../../project-stage-lifecycle-schema';
import type { ProjectStageLifecycleReceipt } from '../../project-stage-lifecycle-types';

type Result = { saved: boolean; message: string };
const uuid = z.uuid();

type LifecycleResult =
  ProjectStageLifecycleReceipt | { ok: false; message: string };

async function stageLifecycleReceipt(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<LifecycleResult> {
  try {
    const command = projectStageLifecycleCommandSchema.parse(input);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw new Error('Select an active company.');
    const response = await services.client.rpc(
      readOnly
        ? 'construction_stage_execution_receipt_read'
        : 'construction_stage_execution_commit',
      {
        p_org: active.organizationId,
        p_project: command.projectId,
        p_stage: command.target.stageId,
        p_title: command.target.title,
        p_context: command.target.context,
        p_expected_version: command.target.version,
        p_status: command.target.status,
        p_action: command.values.action,
        p_submission: submission,
      },
    );
    if (response.error) throw new Error(response.error.message);
    if (readOnly && response.data === null)
      return {
        ok: false,
        message:
          'No receipt has been confirmed for this original stage action. Its saved copy remains held.',
      };
    const result = projectStageLifecycleDatabaseReceiptSchema.safeParse(
      response.data,
    );
    const expectedStatus = projectStageLifecycleResultStatus(
      command.values.action,
    );
    if (
      !result.success ||
      result.data.organization_id !== active.organizationId ||
      result.data.project_id !== command.projectId ||
      result.data.stage_id !== command.target.stageId ||
      result.data.action !== command.values.action ||
      result.data.context !== command.target.context ||
      result.data.version !== command.target.version + 1 ||
      result.data.status !== expectedStatus ||
      result.data.submission_id !== submission
    )
      return {
        ok: false,
        message:
          'This stage action could not be confirmed. Its saved copy remains held.',
      };
    try {
      for (const suffix of ['', '/timeline', '/checks', '/execution'])
        revalidatePath('/dashboard/projects/' + command.projectId + suffix);
      revalidatePath('/client');
    } catch {
      // An accepted database receipt is durable even if refreshing a view fails.
    }
    return {
      ok: true,
      operation: 'stage_execution',
      projectId: command.projectId,
      stageId: command.target.stageId,
      action: command.values.action,
      context: command.target.context,
      version: result.data.version,
      status: expectedStatus,
      submissionId: submission,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the exact construction stage, source and action.'
          : error instanceof Error
            ? error.message.slice(0, 220)
            : 'The construction stage action could not be confirmed.',
    };
  }
}

export async function submitConstructionStageLifecycle(
  input: unknown,
  submissionId: string,
): Promise<LifecycleResult> {
  return stageLifecycleReceipt(input, submissionId, false);
}

export async function lookupConstructionStageLifecycle(
  input: unknown,
  submissionId: string,
): Promise<LifecycleResult> {
  return stageLifecycleReceipt(input, submissionId, true);
}

export async function saveConstructionStageExecution(
  projectId: string,
  stageId: string,
  operation: string,
): Promise<Result> {
  try {
    uuid.parse(projectId);
    uuid.parse(stageId);
    const action = z
      .enum([
        'start',
        'pause',
        'resume',
        'submit_for_qc',
        'reopen',
        'mark_complete',
      ])
      .parse(operation);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Select an active company.');
    const { data, error } =
      action === 'mark_complete'
        ? await services.client.rpc(
            'site_preparation_complete_command' as never,
            {
              p_org: org.organizationId,
              p_project: projectId,
              p_stage: stageId,
            } as never,
          )
        : await services.client.rpc(
            'construction_stage_execution_command' as never,
            {
              p_org: org.organizationId,
              p_project: projectId,
              p_stage: stageId,
              p_action: action,
              p_note: '',
            } as never,
          );
    if (error) throw new Error(error.message);
    const confirmation = z
      .object({
        saved: z.literal(true),
        status: z.literal(projectStageLifecycleResultStatus(action)),
      })
      .strict()
      .safeParse(data);
    if (!confirmation.success)
      throw new Error(
        'The stage change could not be confirmed. Refresh the current stage before making another change.',
      );
    try {
      for (const route of ['', '/timeline', '/checks', '/execution']) {
        revalidatePath('/dashboard/projects/' + projectId + route);
      }
      revalidatePath('/client');
    } catch {
      // Refresh failures cannot turn an accepted canonical write into failure.
    }
    const words: Record<typeof action, string> = {
      start:
        'Stage started. Other eligible floors and work stages may proceed in parallel.',
      pause: 'This stage is paused; other active stages are unchanged.',
      resume: 'Stage resumed.',
      submit_for_qc:
        'Field work recorded as ready for formal QC. Certification remains separate.',
      reopen: 'Stage reopened for corrections and additional work.',
      mark_complete:
        'Site preparation completed with owner-recorded work and checks. No QC is required for this stage.',
    };
    return { saved: true, message: words[action] };
  } catch (error) {
    return {
      saved: false,
      message:
        error instanceof Error
          ? error.message
          : 'Stage change could not be saved.',
    };
  }
}
