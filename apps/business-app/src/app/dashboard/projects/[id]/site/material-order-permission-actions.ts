'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  projectMaterialOrderPermissionCommandSchema,
  projectMaterialOrderPermissionFormSchema,
  projectMaterialOrderPermissionStaticValid,
  projectMaterialOrderPermissionDatabaseReceiptSchema,
  projectMaterialOrderPermissionReceiptSchema,
  projectMaterialOrderPermissionReceiptMatches,
  validateProjectMaterialOrderPermissionSubmission,
} from '../../project-material-order-permission-schema';
import { parseProjectMaterialOrderPermissionContext } from '../../project-material-order-permission-data';
import type {
  ProjectMaterialOrderPermissionCommand,
  ProjectMaterialOrderPermissionReceipt,
  ProjectMaterialOrderPermissionForm,
} from '../../project-material-order-permission-types';
import { evidenceStatementWasRejected } from './evidence-commit';
type Result =
  ProjectMaterialOrderPermissionReceipt | { ok: false; message: string };
function confirmed(
  value: unknown,
  org: string,
  command: ProjectMaterialOrderPermissionCommand,
  submission: string,
): ProjectMaterialOrderPermissionReceipt {
  const parsed =
    projectMaterialOrderPermissionDatabaseReceiptSchema.safeParse(value);
  if (!parsed.success || parsed.data.organization_id !== org)
    throw Error(
      'The original saved command could not be confirmed. Keep its retained copy for review.',
    );
  const r = parsed.data;
  const receipt = projectMaterialOrderPermissionReceiptSchema.parse({
    ok: true,
    operation: 'material_order_permission',
    projectId: r.project_id,
    submissionId: r.submission_id,
    target: r.target,
    values: r.values,
    result: r.result,
  });
  if (
    !projectMaterialOrderPermissionReceiptMatches(receipt, command, submission)
  )
    throw Error(
      'The acknowledgment does not match this original saved command.',
    );
  return receipt;
}
function refresh(projectId: string) {
  try {
    for (const suffix of ['', '/team', '/procurement', '/execution'])
      revalidatePath('/dashboard/projects/' + projectId + suffix);
    revalidatePath('/client');
  } catch {
    /* A confirmed canonical receipt remains accepted. */
  }
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = projectMaterialOrderPermissionCommandSchema.parse(input);
    const submission = z.uuid().parse(submissionId);
    const service = await serverServices();
    await service.authorization.requireAuthenticatedUser();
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
    const prior = await service.client.rpc(
      'project_material_order_permission_receipt_read',
      args,
    );
    if (prior.error) throw Error(prior.error.message);
    let receipt: ProjectMaterialOrderPermissionReceipt;
    if (prior.data !== null)
      receipt = confirmed(prior.data, org, command, submission);
    else if (readOnly)
      return {
        ok: false,
        message:
          'No original acknowledgment has been confirmed. The saved command remains held.',
      };
    else {
      const saved = await service.client.rpc(
        'project_material_order_permission_commit',
        args,
      );
      if (saved.error) throw Error(saved.error.message);
      receipt = confirmed(saved.data, org, command, submission);
    }
    refresh(command.projectId);
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the original form and its reviewed project source.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The saved command needs review.',
    };
  }
}
export async function submitProjectMaterialOrderPermission(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupProjectMaterialOrderPermission(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}
export async function saveHostedProjectMaterialOrderPermission(
  projectId: string,
  values: ProjectMaterialOrderPermissionForm,
): Promise<Result> {
  let dispatched = false;
  try {
    z.uuid().parse(projectId);
    if (
      !projectMaterialOrderPermissionFormSchema.safeParse(values).success ||
      !projectMaterialOrderPermissionStaticValid(values)
    )
      throw Error('Check the complete original form before saving.');

    const service = await serverServices();
    await service.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    const org = active.organizationId;
    const context = await service.client.rpc(
      'project_material_order_permission_context',
      { p_org: org, p_project: projectId },
    );
    if (context.error) throw Error(context.error.message);
    const current = parseProjectMaterialOrderPermissionContext(
      context.data,
      org,
      projectId,
    );
    const selected = current.source;
    if (!current.access.complete || !current.access.submit || !selected?.submit)
      throw Error(
        'Review the current project source and your permission before saving.',
      );
    const { submit, blockers, currentValues, ...target } = selected;
    void submit;
    void blockers;
    void currentValues;
    const command = validateProjectMaterialOrderPermissionSubmission(
      projectId,
      target,
      values,
      current.members,
    );
    const submission = crypto.randomUUID();
    dispatched = true;
    const saved = await service.client.rpc(
      'project_material_order_permission_commit',
      {
        p_org: org,
        p_project: projectId,
        p_target: command.target,
        p_values: command.values,
        p_submission: submission,
      },
    );
    if (saved.error) {
      if (evidenceStatementWasRejected(saved.error)) dispatched = false;
      throw Error(saved.error.message);
    }
    const receipt = confirmed(saved.data, org, command, submission);
    refresh(projectId);
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message: dispatched
        ? 'The outcome could not be confirmed. Refresh and review the current project record before retrying.'
        : error instanceof Error
          ? error.message.slice(0, 300)
          : 'The project command could not be confirmed.',
    };
  }
}
