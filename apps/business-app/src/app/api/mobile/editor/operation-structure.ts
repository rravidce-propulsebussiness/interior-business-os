import { z } from 'zod';
import {
  lookupOperationStructure,
  submitOperationStructure,
} from '../../../dashboard/operations/operation-structure-actions';
import { operationStructureOriginalSchema } from '../../../dashboard/operations/operation-structure-command';
import type { OperationStructureReceipt } from '../../../dashboard/operations/operation-structure-types';

/** Recover only the exact stored original on the receipt path. Missing proof
 * never falls through to a structure writer or creates a new record. */
export async function deliverOperationStructure(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<OperationStructureReceipt | { ok: false; message: string }> {
  try {
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    // Preserve unfinished historical raw input so an original receipt can be
    // recovered before today's source, reference and submission validation.
    const command = operationStructureOriginalSchema.parse(input);
    return readOnly
      ? await lookupOperationStructure(command, submission)
      : await submitOperationStructure(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original plan structure, references and current source before continuing.',
    };
  }
}
