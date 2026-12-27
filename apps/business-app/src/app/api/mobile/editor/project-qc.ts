import { z } from 'zod';
import {
  lookupProjectStageQc,
  submitProjectStageQc,
} from '../../../dashboard/projects/[id]/site/onsite-qc-actions';
import { projectStageQcCommandSchema } from '../../../dashboard/projects/project-stage-qc-schema';
import type { ProjectStageQcReceipt } from '../../../dashboard/projects/project-stage-qc-types';

export async function deliverProjectQc(
  input: unknown,
  submissionId: string,
  file: File | null = null,
  lookup = false,
): Promise<ProjectStageQcReceipt | { ok: false; message: string }> {
  try {
    const command = projectStageQcCommandSchema.parse(input);
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    if (readOnly) {
      if (file !== null)
        throw new Error('Receipt lookup cannot attach a file.');
      return await lookupProjectStageQc(command, submission);
    }
    if (
      command.values.photo.kind === 'upload'
        ? !(file instanceof File)
        : file !== null
    )
      throw new Error('Choose the exact inspection photo before submitting.');
    return await submitProjectStageQc(command, submission, file);
  } catch {
    return {
      ok: false,
      message:
        'Check the original inspection item, on-site confirmation and photo evidence.',
    };
  }
}
