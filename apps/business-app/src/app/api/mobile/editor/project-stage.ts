import { z } from 'zod';
import {
  lookupConstructionStageLifecycle,
  submitConstructionStageLifecycle,
} from '../../../dashboard/projects/[id]/site/stage-execution-actions';
import { projectStageLifecycleCommandSchema } from '../../../dashboard/projects/project-stage-lifecycle-schema';
import type { ProjectStageLifecycleReceipt } from '../../../dashboard/projects/project-stage-lifecycle-types';

/** Separate fixed writers and read-only lookup functions prevent an unknown
 * receipt from accidentally invoking the legacy website lifecycle action. */
export async function deliverProjectStage(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<ProjectStageLifecycleReceipt | { ok: false; message: string }> {
  try {
    const command = projectStageLifecycleCommandSchema.parse(input);
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    return readOnly
      ? await lookupConstructionStageLifecycle(command, submission)
      : await submitConstructionStageLifecycle(command, submission);
  } catch {
    return {
      ok: false,
      message: 'Check the exact construction stage, source and action.',
    };
  }
}
