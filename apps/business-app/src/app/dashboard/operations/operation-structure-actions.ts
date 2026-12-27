'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  operationStructureOriginalSchema,
  operationStructureCommandSchema,
} from './operation-structure-command';
import {
  operationStructureActionSchema,
  operationStructureReceiptSchema,
  operationStructureReceiptMatches,
} from './operation-structure-model';
import type {
  OperationStructureCommand,
  OperationStructureReceipt,
} from './operation-structure-types';

type Result = OperationStructureReceipt | { ok: false; message: string };
const databaseReceipt = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    submission_id: z.uuid(),
    operation: operationStructureActionSchema,
    target: z.unknown(),
    values: z.unknown(),
    result: z.unknown(),
  })
  .strict();
function confirmed(
  value: unknown,
  organization: string,
  original: OperationStructureCommand,
  submission: string,
): OperationStructureReceipt {
  const parsed = databaseReceipt.safeParse(value);
  if (!parsed.success || parsed.data.organization_id !== organization)
    throw Error(
      'The original schedule structure outcome could not be confirmed. Keep its retained copy.',
    );
  const d = parsed.data;
  const receipt = operationStructureReceiptSchema.parse({
    ok: true,
    operation: d.operation,
    projectId: d.project_id,
    submissionId: d.submission_id,
    target: d.target,
    values: d.values,
    result: d.result,
  });
  if (
    receipt.result.record.organization_id !== organization ||
    !operationStructureReceiptMatches(receipt, original, submission)
  )
    throw Error(
      'The acknowledgment does not match the exact original structure change.',
    );
  return receipt;
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = operationStructureOriginalSchema.parse(input);
    const submission = z
      .uuid()
      .refine((value) => value === value.toLowerCase())
      .parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    const organization = active.organizationId;
    const args = {
      p_org: organization,
      p_project: command.projectId,
      p_operation: command.operation,
      p_target: command.target,
      p_values: command.values,
      p_submission: submission,
    };
    // Current entity read scope independently authorizes original recovery.
    const original = await services.client.rpc(
      'operation_structure_receipt_read',
      args,
    );
    if (original.error) throw Error(original.error.message);
    if (original.data !== null)
      return confirmed(original.data, organization, command, submission);
    if (readOnly)
      return {
        ok: false,
        message:
          'No original acknowledgment has been confirmed. The retained change remains held.',
      };
    operationStructureCommandSchema.parse(command);
    const result = await services.client.rpc(
      'operation_structure_commit',
      args,
    );
    if (result.error) throw Error(result.error.message);
    const receipt = confirmed(result.data, organization, command, submission);
    try {
      revalidatePath('/dashboard/operations', 'layout');
      revalidatePath('/dashboard/projects/' + command.projectId);
    } catch {
      /* A cache failure cannot erase the canonical original receipt. */
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the retained raw fields and their exact reviewed source.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The retained structure change needs review.',
    };
  }
}
export async function submitOperationStructure(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupOperationStructure(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}
