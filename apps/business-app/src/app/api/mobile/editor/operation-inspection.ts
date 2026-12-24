import { z } from 'zod';
import {
  lookupOperationInspection,
  submitOperationInspection,
} from '../../../dashboard/operations/operation-inspection-actions';
import { operationInspectionOriginalSchema } from '../../../dashboard/operations/operation-inspection-command';
import { operationInspectionUuidSchema } from '../../../dashboard/operations/operation-inspection-schema';
import type { OperationInspectionReceipt } from '../../../dashboard/operations/operation-inspection-types';

/** Original receipt lookup is a distinct read path. It never invokes inspection
 * creation, approval, or another mutation when the original outcome is absent. */
export async function deliverOperationInspection(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationInspectionReceipt | { ok: false; message: string }> {
  try {
    const submission = operationInspectionUuidSchema.parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    // The canonical wrapper recovers a stored receipt before applying today's
    // submission rules. Keep that ordering for repeated original identities.
    const command = operationInspectionOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationInspection(command, submission)
      : await submitOperationInspection(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original inspection, frozen checklist and current inspection source before continuing.',
    };
  }
}
