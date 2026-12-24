import { z } from 'zod';
import {
  lookupOperationWorkOrder,
  submitOperationWorkOrder,
} from '../../../dashboard/operations/operation-work-order-actions';
import { operationWorkOrderOriginalSchema } from '../../../dashboard/operations/operation-work-order-schema';
import type { OperationWorkOrderReceipt } from '../../../dashboard/operations/operation-work-order-types';
export async function deliverOperationWorkOrder(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationWorkOrderReceipt | { ok: false; message: string }> {
  try {
    const id = z.uuid().parse(submissionId),
      command = operationWorkOrderOriginalSchema.parse(input);
    z.boolean().parse(lookup);
    return lookup
      ? await lookupOperationWorkOrder(command, id)
      : await submitOperationWorkOrder(command, id);
  } catch {
    return {
      ok: false,
      message: 'Review the exact saved work order and its original source.',
    };
  }
}
