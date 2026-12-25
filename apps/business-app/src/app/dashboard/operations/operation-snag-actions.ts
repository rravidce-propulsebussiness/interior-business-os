'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  operationSnagCommandSchema,
  operationSnagOriginalSchema,
} from './operation-snag-command';
import {
  operationSnagActionSchema,
  operationSnagUuidSchema,
} from './operation-snag-schema';
import {
  operationSnagReceiptMatches,
  operationSnagReceiptSchema,
} from './operation-snag-model';
import type {
  OperationSnagCommand,
  OperationSnagReceipt,
} from './operation-snag-types';

type Result = OperationSnagReceipt | { ok: false; message: string };
const databaseReceipt = z
  .object({
    organization_id: operationSnagUuidSchema,
    actor_id: operationSnagUuidSchema,
    project_id: operationSnagUuidSchema,
    submission_id: operationSnagUuidSchema,
    operation: operationSnagActionSchema,
    target: z.unknown(),
    values: z.unknown(),
    result: z.unknown(),
  })
  .strict();
async function confirmed(
  value: unknown,
  organizationId: string,
  actorId: string,
  original: OperationSnagCommand,
  submissionId: string,
): Promise<OperationSnagReceipt> {
  const row = databaseReceipt.parse(value);
  if (row.organization_id !== organizationId || row.actor_id !== actorId)
    throw Error('The original snag actor and company could not be confirmed.');
  const receipt = operationSnagReceiptSchema.parse({
    ok: true,
    operation: row.operation,
    projectId: row.project_id,
    submissionId: row.submission_id,
    target: row.target,
    values: row.values,
    result: row.result,
  });
  if (
    receipt.result.record.organization_id !== organizationId ||
    (receipt.operation === 'snag_create' &&
      receipt.result.record.created_by !== actorId) ||
    !(await operationSnagReceiptMatches(receipt, original, submissionId))
  )
    throw Error(
      'The acknowledgment does not match the exact original snag change.',
    );
  return receipt;
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = operationSnagOriginalSchema.parse(input);
    const submission = operationSnagUuidSchema.parse(submissionId);
    const services = await serverServices();
    const user = await services.authorization.requireAuthenticatedUser();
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
    const original = await services.client.rpc(
      'operation_snag_receipt_read',
      args,
    );
    if (original.error) throw Error(original.error.message);
    if (original.data !== null)
      return await confirmed(
        original.data,
        organization,
        user.id,
        command,
        submission,
      );
    if (readOnly)
      return {
        ok: false,
        message:
          'No original snag acknowledgment has been confirmed. The retained change remains held.',
      };
    operationSnagCommandSchema.parse(command);
    const result = await services.client.rpc('operation_snag_commit', args);
    if (result.error) throw Error(result.error.message);
    const receipt = await confirmed(
      result.data,
      organization,
      user.id,
      command,
      submission,
    );
    try {
      revalidatePath('/dashboard/operations', 'layout');
      revalidatePath('/dashboard/projects/' + command.projectId);
    } catch {
      /* A later cache refresh cannot erase a committed original receipt. */
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the retained raw snag fields and their exact reviewed source.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The retained snag change needs review.',
    };
  }
}
export async function submitOperationSnag(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupOperationSnag(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}
