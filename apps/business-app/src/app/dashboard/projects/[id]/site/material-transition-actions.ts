'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  projectMaterialTransitionCommandSchema,
  projectMaterialTransitionOriginalSchema,
  projectMaterialTransitionDatabaseReceiptSchema,
  projectMaterialTransitionReceiptSchema,
  projectMaterialTransitionValuesValid,
  validateProjectMaterialTransitionSubmission,
} from '../../project-material-transition-schema';
import type {
  ProjectMaterialTransitionCommand,
  ProjectMaterialTransitionReceipt,
  ProjectMaterialTransitionForm,
} from '../../project-material-transition-types';
import { parseProjectMaterialTransitionContext } from '../../project-material-transition-data';
import { evidenceStatementWasRejected } from './evidence-commit';
type Result = ProjectMaterialTransitionReceipt | { ok: false; message: string };
function confirmed(
  value: unknown,
  org: string,
  command: ProjectMaterialTransitionCommand,
  submissionId: string,
): ProjectMaterialTransitionReceipt {
  const parsed =
    projectMaterialTransitionDatabaseReceiptSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== org ||
    parsed.data.project_id !== command.projectId ||
    parsed.data.submission_id !== submissionId ||
    parsed.data.material_id !== command.target.materialId ||
    JSON.stringify(parsed.data.target) !== JSON.stringify(command.target) ||
    JSON.stringify(parsed.data.values) !== JSON.stringify(command.values)
  )
    throw Error(
      'The original material transition could not be confirmed. Keep its saved copy for review.',
    );
  return projectMaterialTransitionReceiptSchema.parse({
    ok: true,
    operation: 'material_transition',
    projectId: command.projectId,
    materialId: command.target.materialId,
    submissionId,
    target: command.target,
    values: command.values,
    result: parsed.data.result,
  });
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = (
      readOnly
        ? projectMaterialTransitionOriginalSchema
        : projectMaterialTransitionCommandSchema
    ).parse(input);
    const submission = z.uuid().parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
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
    const prior = await services.client.rpc(
      'project_material_transition_receipt_read',
      args,
    );
    if (prior.error) throw Error(prior.error.message);
    let receipt: ProjectMaterialTransitionReceipt;
    if (prior.data !== null)
      receipt = confirmed(prior.data, org, command, submission);
    else if (readOnly)
      return {
        ok: false,
        message:
          'No original material receipt has been confirmed. Its saved decision and delivery details remain held.',
      };
    else {
      const saved = await services.client.rpc(
        'project_material_transition_commit',
        args,
      );
      if (saved.error) throw Error(saved.error.message);
      receipt = confirmed(saved.data, org, command, submission);
    }
    try {
      for (const suffix of ['', '/timeline', '/procurement', '/execution'])
        revalidatePath('/dashboard/projects/' + command.projectId + suffix);
      revalidatePath('/client');
    } catch {
      /* Exact accepted material receipt survives refresh failure. */
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the material decision and its original delivery details.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The saved material transition needs review.',
    };
  }
}
export async function submitProjectMaterialTransition(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupProjectMaterialTransition(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}

/** The hosted forms use the same transaction so validation/details cannot fail
 * after a material state transition has already committed. */
export async function saveHostedProjectMaterialTransition(
  projectId: string,
  materialId: string,
  values: ProjectMaterialTransitionForm,
): Promise<Result> {
  let dispatched = false;
  try {
    z.uuid().parse(projectId);
    z.uuid().parse(materialId);
    if (!projectMaterialTransitionValuesValid(values))
      throw Error(
        'Check the material decision and its original delivery details.',
      );
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    const org = active.organizationId;
    const source = await services.client.rpc(
      'project_material_transition_context',
      { p_org: org, p_project: projectId },
    );
    if (source.error) throw Error(source.error.message);
    const context = parseProjectMaterialTransitionContext(
      source.data,
      org,
      projectId,
    );
    const selected = context.sources.find(
      (item) => item.materialId === materialId,
    );
    if (
      !context.access.submit ||
      !selected ||
      !values.action ||
      !selected.actions.includes(values.action)
    )
      throw Error(
        'Review the current material and your project permission before saving this action.',
      );
    const { actions, blockers, currentValues, ...target } = selected;
    void actions;
    void blockers;
    void currentValues;
    const command = validateProjectMaterialTransitionSubmission(
      projectId,
      target,
      values,
      context.policy,
    );
    const submission = crypto.randomUUID();
    dispatched = true;
    const saved = await services.client.rpc(
      'project_material_transition_commit',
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
    try {
      for (const suffix of [
        '',
        '/site',
        '/timeline',
        '/procurement',
        '/execution',
      ])
        revalidatePath('/dashboard/projects/' + projectId + suffix);
      revalidatePath('/client');
    } catch {
      /* A confirmed atomic transition remains accepted. */
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message: dispatched
        ? 'Material outcome could not be confirmed. Refresh and review the material before retrying.'
        : error instanceof Error
          ? error.message.slice(0, 300)
          : 'The material command could not be confirmed. Review the current register.',
    };
  }
}
