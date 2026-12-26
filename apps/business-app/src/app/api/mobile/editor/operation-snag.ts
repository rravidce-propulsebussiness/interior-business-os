import { z } from 'zod';
import {
  lookupOperationSnag,
  submitOperationSnag,
} from '../../../dashboard/operations/operation-snag-actions';
import { operationSnagOriginalSchema } from '../../../dashboard/operations/operation-snag-command';
import { operationSnagUuidSchema } from '../../../dashboard/operations/operation-snag-schema';
import type { OperationSnagReceipt } from '../../../dashboard/operations/operation-snag-types';

/** Original receipt lookup is a distinct read path. It never invokes snag
 * creation, approval, or another mutation when the original outcome is absent. */
export async function deliverOperationSnag(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationSnagReceipt | { ok: false; message: string }> {
  try {
    const submission = operationSnagUuidSchema.parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    // The canonical wrapper recovers a stored receipt before applying today's
    // submission rules. Keep that ordering for repeated original identities.
    const command = operationSnagOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationSnag(command, submission)
      : await submitOperationSnag(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original snag, current record and current snag source before continuing.',
    };
  }
}
