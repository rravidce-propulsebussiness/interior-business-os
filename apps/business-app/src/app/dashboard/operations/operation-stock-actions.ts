'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import {
  operationStockCommandSchema,
  operationStockOriginalSchema,
} from './operation-stock-command';
import {
  operationStockActionSchema,
  operationStockUuidSchema,
} from './operation-stock-schema';
import {
  operationStockReceiptMatches,
  operationStockReceiptSchema,
} from './operation-stock-model';
import type {
  OperationStockCommand,
  OperationStockReceipt,
} from './operation-stock-types';

type Result = OperationStockReceipt | { ok: false; message: string };
const databaseReceipt = z
  .object({
    organization_id: operationStockUuidSchema,
    actor_id: operationStockUuidSchema,
    project_id: operationStockUuidSchema.nullable(),
    submission_id: operationStockUuidSchema,
    operation: operationStockActionSchema,
    target: z.unknown(),
    values: z.unknown(),
    result: z.unknown(),
  })
  .strict();
async function confirmed(
  value: unknown,
  organizationId: string,
  actorId: string,
  original: OperationStockCommand,
  submissionId: string,
): Promise<OperationStockReceipt> {
  const row = databaseReceipt.parse(value);
  if (row.organization_id !== organizationId || row.actor_id !== actorId)
    throw Error('The original stock actor and company could not be confirmed.');
  const receipt = operationStockReceiptSchema.parse({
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
    receipt.result.record.created_by !== actorId ||
    !(await operationStockReceiptMatches(receipt, original, submissionId))
  )
    throw Error(
      'The acknowledgment does not match the exact original stock change.',
    );
  return receipt;
}
async function deliver(
  input: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<Result> {
  try {
    const command = operationStockOriginalSchema.parse(input);
    const submission = operationStockUuidSchema.parse(submissionId);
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
      'operation_stock_receipt_read',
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
          'No original stock acknowledgment has been confirmed. The retained change remains held.',
      };
    operationStockCommandSchema.parse(command);
    const result = await services.client.rpc('operation_stock_commit', args);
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
      if (command.projectId !== null)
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
          ? 'Check the retained raw stock fields and their exact reviewed source.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The retained stock change needs review.',
    };
  }
}
export async function submitOperationStock(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, false);
}
export async function lookupOperationStock(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return deliver(input, submissionId, true);
}
