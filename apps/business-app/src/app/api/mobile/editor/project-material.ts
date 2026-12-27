import { z } from 'zod';
import {
  lookupProjectMaterialTransition,
  submitProjectMaterialTransition,
} from '../../../dashboard/projects/[id]/site/material-transition-actions';
import {
  projectMaterialTransitionCommandSchema,
  projectMaterialTransitionOriginalSchema,
} from '../../../dashboard/projects/project-material-transition-schema';
import type { ProjectMaterialTransitionReceipt } from '../../../dashboard/projects/project-material-transition-types';

export async function deliverProjectMaterial(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<ProjectMaterialTransitionReceipt | { ok: false; message: string }> {
  try {
    const command = (
      z.boolean().parse(lookup)
        ? projectMaterialTransitionOriginalSchema
        : projectMaterialTransitionCommandSchema
    ).parse(input);
    const submission = z.uuid().parse(submissionId);
    return z.boolean().parse(lookup)
      ? await lookupProjectMaterialTransition(command, submission)
      : await submitProjectMaterialTransition(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original material, current action and retained delivery values.',
    };
  }
}
