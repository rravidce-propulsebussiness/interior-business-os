import { z } from 'zod';
import {
  lookupOperationRequest,
  submitOperationRequest,
} from '../../../dashboard/operations/operation-request-actions';
import { operationRequestOriginalSchema } from '../../../dashboard/operations/operation-request-schema';
import type { OperationRequestReceipt } from '../../../dashboard/operations/operation-request-types';

/** Original receipt lookup is a distinct read path. It never invokes request
 * creation, approval, or another mutation when the original outcome is absent. */
export async function deliverOperationRequest(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationRequestReceipt | { ok: false; message: string }> {
  try {
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    // The canonical wrapper recovers a stored receipt before applying today's
    // submission rules. Keep that ordering for repeated original identities.
    const command = operationRequestOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationRequest(command, submission)
      : await submitOperationRequest(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original material issue request and its saved quantities before continuing.',
    };
  }
}
