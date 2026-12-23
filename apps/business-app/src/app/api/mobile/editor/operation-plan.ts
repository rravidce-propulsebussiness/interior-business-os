import { z } from 'zod';
import {
  lookupOperationPlan,
  submitOperationPlan,
} from '../../../dashboard/operations/operation-plan-actions';
import { operationPlanOriginalSchema } from '../../../dashboard/operations/operation-plan-schema';
import type { OperationPlanReceipt } from '../../../dashboard/operations/operation-plan-types';

/** Original receipt lookup is a distinct read path. It never invokes plan
 * creation, approval, or another mutation when the original outcome is absent. */
export async function deliverOperationPlan(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationPlanReceipt | { ok: false; message: string }> {
  try {
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    // The canonical wrapper recovers a stored receipt before applying today's
    // submission rules. Keep that ordering for repeated original identities.
    const command = operationPlanOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationPlan(command, submission)
      : await submitOperationPlan(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original execution plan, estimate basis and current source before continuing.',
    };
  }
}
