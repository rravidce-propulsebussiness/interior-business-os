import { z } from 'zod';
import {
  lookupProjectMaterialOrderPermission,
  submitProjectMaterialOrderPermission,
} from '../../../dashboard/projects/[id]/site/material-order-permission-actions';
import {
  lookupProjectMaterialCash,
  submitProjectMaterialCash,
} from '../../../dashboard/projects/[id]/site/material-cash-actions';
import { projectMaterialOrderPermissionCommandSchema } from '../../../dashboard/projects/project-material-order-permission-schema';
import {
  projectMaterialCashCommandSchema,
  projectMaterialCashOriginalSchema,
} from '../../../dashboard/projects/project-material-cash-schema';
import type { ProjectMaterialOrderPermissionReceipt } from '../../../dashboard/projects/project-material-order-permission-types';
import type { ProjectMaterialCashReceipt } from '../../../dashboard/projects/project-material-cash-types';

/** The dispatch and original-receipt endpoints have distinct wire kinds. An
 * original receipt lookup can never fall back to a canonical mutation. */
export async function deliverProjectProcurement(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<
  | ProjectMaterialOrderPermissionReceipt
  | ProjectMaterialCashReceipt
  | { ok: false; message: string }
> {
  try {
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    const command = z
      .union([
        projectMaterialOrderPermissionCommandSchema,
        readOnly
          ? projectMaterialCashOriginalSchema
          : projectMaterialCashCommandSchema,
      ])
      .parse(input);
    if (command.operation === 'material_order_permission')
      return readOnly
        ? await lookupProjectMaterialOrderPermission(command, submission)
        : await submitProjectMaterialOrderPermission(command, submission);
    return readOnly
      ? await lookupProjectMaterialCash(command, submission)
      : await submitProjectMaterialCash(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Review the original ordering permission or direct supplier cash record and its saved values.',
    };
  }
}
