import { z } from 'zod';
import {
  lookupOperationHandover,
  submitOperationHandover,
} from '../../../dashboard/operations/operation-handover-actions';
import { operationHandoverOriginalSchema } from '../../../dashboard/operations/operation-handover-schema';
import type { OperationHandoverReceipt } from '../../../dashboard/operations/operation-handover-types';

/** Original receipt lookup is a distinct read path. It never invokes handover
 * creation, approval, or another mutation when the original outcome is absent. */
export async function deliverOperationHandover(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationHandoverReceipt | { ok: false; message: string }> {
  try {
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    // The canonical wrapper recovers a stored receipt before applying today's
    // submission rules. Keep that ordering for repeated original identities.
    const command = operationHandoverOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationHandover(command, submission)
      : await submitOperationHandover(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original handover, frozen checklist and current plan before continuing.',
    };
  }
}
