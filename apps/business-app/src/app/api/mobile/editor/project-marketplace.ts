import { z } from 'zod';
import {
  lookupProjectMarketplaceRequest,
  submitProjectMarketplaceRequest,
} from '../../../dashboard/projects/[id]/site/stage-checklist-actions';
import { projectMarketplaceRequestCommandSchema } from '../../../dashboard/projects/project-marketplace-request-schema';
import type { ProjectMarketplaceRequestReceipt } from '../../../dashboard/projects/project-marketplace-request-types';

export async function deliverProjectMarketplace(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<ProjectMarketplaceRequestReceipt | { ok: false; message: string }> {
  try {
    const command = projectMarketplaceRequestCommandSchema.parse(input);
    const submission = z.uuid().parse(submissionId);
    return z.boolean().parse(lookup)
      ? await lookupProjectMarketplaceRequest(command, submission)
      : await submitProjectMarketplaceRequest(command, submission);
  } catch {
    return {
      ok: false,
      message: 'Check the exact approved material and supplier offer.',
    };
  }
}
