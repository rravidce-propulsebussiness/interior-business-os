import {
  lookupOperationAdmin,
  submitOperationAdmin,
} from '../../../dashboard/operations/operation-admin-actions';
import {
  operationAdminOriginalSchema,
  operationAdminUuid,
} from '../../../dashboard/operations/operation-admin-model';
export async function deliverOperationAdmin(
  value: unknown,
  submissionId: string,
  lookup: boolean,
) {
  try {
    const original = operationAdminOriginalSchema.parse(value);
    operationAdminUuid.parse(submissionId);
    if (typeof lookup !== 'boolean') throw Error();
    return lookup
      ? await lookupOperationAdmin(original, submissionId)
      : await submitOperationAdmin(original, submissionId);
  } catch {
    return {
      ok: false as const,
      message:
        'Keep the exact administration original and its submission identity.',
    };
  }
}
