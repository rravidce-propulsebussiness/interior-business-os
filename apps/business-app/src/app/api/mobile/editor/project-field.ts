import { z } from 'zod';
import {
  lookupProjectStageField,
  submitProjectStageField,
} from '../../../dashboard/projects/[id]/site/field-actions';
import {
  projectStageFieldCommandSchema,
  projectStageFieldOriginalSchema,
  projectStageFieldUsesPhoto,
} from '../../../dashboard/projects/project-stage-field-schema';
import type { ProjectStageFieldReceipt } from '../../../dashboard/projects/project-stage-field-types';

/** The immutable command retains every raw field. Only a photograph consumed by
 * this canonical action may be uploaded; unrelated partial imports stay local. */
export async function deliverProjectField(
  input: unknown,
  submissionId: string,
  file: File | null = null,
  lookup = false,
): Promise<ProjectStageFieldReceipt | { ok: false; message: string }> {
  try {
    const command = (
      z.boolean().parse(lookup)
        ? projectStageFieldOriginalSchema
        : projectStageFieldCommandSchema
    ).parse(input);
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    if (readOnly) {
      if (file !== null)
        throw new Error('Receipt lookup cannot attach a file.');
      return await lookupProjectStageField(command, submission);
    }
    const uploads =
      projectStageFieldUsesPhoto(command.target, command.values.action) &&
      command.values.photo?.kind === 'upload';
    if (uploads ? !(file instanceof File) : file !== null)
      throw new Error(
        'Attach only the exact photograph used by this field action.',
      );
    return await submitProjectStageField(command, submission, file);
  } catch {
    return {
      ok: false,
      message:
        'Review the original work or field check, its action and retained evidence.',
    };
  }
}
