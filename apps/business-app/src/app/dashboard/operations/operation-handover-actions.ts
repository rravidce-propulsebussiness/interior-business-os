'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  operationHandoverOriginalSchema,
  operationHandoverCommandSchema,
  operationHandoverDatabaseReceiptSchema,
  operationHandoverReceiptSchema,
  operationHandoverReceiptMatches,
} from './operation-handover-schema';
import type {
  OperationHandoverCommand,
  OperationHandoverReceipt,
} from './operation-handover-types';

type Result = OperationHandoverReceipt | { ok: false; message: string };
function confirmed(
  value: unknown,
  organization: string,
  command: OperationHandoverCommand,
  submission: string,
): OperationHandoverReceipt {
  const parsed = operationHandoverDatabaseReceiptSchema.safeParse(value);
  if (!parsed.success || parsed.data.organization_id !== organization)
    throw Error(
      'The original handover outcome could not be confirmed. Keep its retained copy.',
    );
  const d = parsed.data;
  const receipt = operationHandoverReceiptSchema.parse({
    ok: true,
    operation: d.operation,
    projectId: d.project_id,
    submissionId: d.submission_id,
    target: d.target,
    values: d.values,
    result: d.result,
  });
  if (!operationHandoverReceiptMatches(receipt, command, submission))
    throw Error(
      'The acknowledgment does not match the exact original handover.',
    );
  return receipt;
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = operationHandoverOriginalSchema.parse(input);
    const submission = z
      .uuid()
      .refine((v) => v === v.toLowerCase())
      .parse(submissionId);
    const service = await serverServices();
    await service.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    const org = active.organizationId;
    const args = {
      p_org: org,
      p_project: command.projectId,
      p_operation: command.operation,
      p_target: command.target,
      p_values: command.values,
      p_submission: submission,
    };
    // Recovery uses current read scope and the original identity. It must not
    // require today's write grant, checklist, readiness, plan status, or creation choices.
    const prior = await service.client.rpc(
      'operation_handover_receipt_read',
      args,
    );
    if (prior.error) throw Error(prior.error.message);
    if (prior.data !== null)
      return confirmed(prior.data, org, command, submission);
    if (readOnly)
      return {
        ok: false,
        message:
          'No original acknowledgment has been confirmed. The retained request remains held.',
      };
    operationHandoverCommandSchema.parse(command);
    const result = await service.client.rpc('operation_handover_commit', args);
    if (result.error) throw Error(result.error.message);
    const receipt = confirmed(result.data, org, command, submission);
    try {
      revalidatePath('/dashboard/operations', 'layout');
      revalidatePath('/dashboard/projects/' + command.projectId);
    } catch {
      /* Cache failure cannot erase an exact canonical receipt. */
    }
    return receipt;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the original raw request and its reviewed source.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The retained handover needs review.',
    };
  }
}
export async function submitOperationHandover(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupOperationHandover(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}
