import { z } from 'zod';
import {
  lookupOperationStock,
  submitOperationStock,
} from '../../../dashboard/operations/operation-stock-actions';
import { operationStockOriginalSchema } from '../../../dashboard/operations/operation-stock-command';
import { operationStockUuidSchema } from '../../../dashboard/operations/operation-stock-schema';
import type { OperationStockReceipt } from '../../../dashboard/operations/operation-stock-types';

/** Receipt lookup cannot append a movement when the original outcome is absent. */
export async function deliverOperationStock(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationStockReceipt | { ok: false; message: string }> {
  try {
    const submission = operationStockUuidSchema.parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    const command = operationStockOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationStock(command, submission)
      : await submitOperationStock(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original stock movement and its current selected source before continuing.',
    };
  }
}
