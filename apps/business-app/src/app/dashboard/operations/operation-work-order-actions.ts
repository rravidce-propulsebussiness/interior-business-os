'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  operationWorkOrderOriginalSchema,
  operationWorkOrderCommandSchema,
  operationWorkOrderDatabaseReceiptSchema,
  operationWorkOrderReceiptSchema,
  operationWorkOrderReceiptMatches,
} from './operation-work-order-schema';
import type {
  OperationWorkOrderCommand,
  OperationWorkOrderReceipt,
} from './operation-work-order-types';

type Result = OperationWorkOrderReceipt | { ok: false; message: string };
function confirmed(
  value: unknown,
  organization: string,
  actor: string,
  command: OperationWorkOrderCommand,
  submission: string,
): OperationWorkOrderReceipt {
  const parsed = operationWorkOrderDatabaseReceiptSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organization ||
    parsed.data.actor_id !== actor
  )
    throw Error(
      'The original work order outcome could not be confirmed. Keep its retained copy.',
    );
  const d = parsed.data;
  const receipt = operationWorkOrderReceiptSchema.parse({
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
    ((command.operation === 'work_order_create' ||
      command.operation === 'work_order_measure') &&
      receipt.result.record.created_by !== actor) ||
    (command.operation === 'measurement_certify' &&
      (!('certified_by' in receipt.result.record) ||
        receipt.result.record.certified_by !== actor)) ||
    !operationWorkOrderReceiptMatches(receipt, command, submission)
  )
    throw Error(
      'The acknowledgment does not match the exact original work order.',
    );
  return receipt;
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = operationWorkOrderOriginalSchema.parse(input);
    const submission = z
      .uuid()
      .refine((v) => v === v.toLowerCase())
      .parse(submissionId);
    const service = await serverServices();
    const user = await service.authorization.requireAuthenticatedUser();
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
    // require today's write grant, item inventory, status, or creation choices.
    const prior = await service.client.rpc(
      'operation_work_order_receipt_read',
      args,
    );
    if (prior.error) throw Error(prior.error.message);
    if (prior.data !== null)
      return confirmed(prior.data, org, user.id, command, submission);
    if (readOnly)
      return {
        ok: false,
        message:
          'No original acknowledgment has been confirmed. The retained work order remains held.',
      };
    operationWorkOrderCommandSchema.parse(command);
    const result = await service.client.rpc(
      'operation_work_order_commit',
      args,
    );
    if (result.error) throw Error(result.error.message);
    const receipt = confirmed(result.data, org, user.id, command, submission);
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
          ? 'Check the original raw work order and its reviewed source.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The retained work order needs review.',
    };
  }
}
export async function submitOperationWorkOrder(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupOperationWorkOrder(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}
