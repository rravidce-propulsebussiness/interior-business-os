import { z } from 'zod';
import {
  projectMaterialTransitionActionSchema,
  projectMaterialTransitionFormSchema,
  projectMaterialTransitionTargetSchema,
  projectMaterialTransitionReceiptSchema,
  projectMaterialTransitionPolicySchema,
  newProjectMaterialTransitionForm,
} from './project-material-transition-schema';
import {
  projectMaterialTransitionCommand,
  projectMaterialTransitionOriginal,
  sameProjectMaterialTransitionTarget,
  sameProjectMaterialTransitionForm,
  type ProjectMaterialTransitionView,
} from './project-material-transition-model';
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const projectMaterialTransitionIdentitySchema = z
  .object({ projectId: z.uuid(), materialId: z.uuid() })
  .strict();
export const projectMaterialTransitionCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
const viewSchema = projectMaterialTransitionIdentitySchema
  .extend({
    supported: z.literal(true),
    token: hash,
    target: projectMaterialTransitionTargetSchema,
    currentTarget: projectMaterialTransitionTargetSchema.nullable(),
    policy: projectMaterialTransitionPolicySchema.nullable(),
    values: projectMaterialTransitionFormSchema.nullable(),
    currentValues: projectMaterialTransitionFormSchema,
    actions: z.array(projectMaterialTransitionActionSchema).max(6),
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: projectMaterialTransitionReceiptSchema.nullable(),
    receiptRequested: z.boolean().optional(),
  })
  .strict();
export function decodeProjectMaterialTransitionView(
  reply: unknown,
  identity: z.infer<typeof projectMaterialTransitionIdentitySchema>,
): ProjectMaterialTransitionView {
  const p = viewSchema.safeParse(reply);
  if (!p.success)
    throw Error(
      'The saved material command could not be confirmed. Its original values remain retained.',
    );
  const v = p.data;
  if (
    v.projectId !== identity.projectId ||
    v.materialId !== identity.materialId ||
    v.target.materialId !== identity.materialId ||
    (v.currentTarget && v.currentTarget.materialId !== identity.materialId) ||
    new Set(v.actions).size !== v.actions.length ||
    v.currentValues.action !== '' ||
    (!v.currentTarget &&
      (!v.values ||
        v.actions.length > 0 ||
        v.canSave ||
        v.canSubmit ||
        v.canStartCurrent ||
        v.canStartFresh ||
        !sameProjectMaterialTransitionForm(
          v.currentValues,
          newProjectMaterialTransitionForm(),
        ))) ||
    (!v.policy &&
      (v.canSave || v.canSubmit || v.canStartCurrent || v.canStartFresh))
  )
    throw Error(
      'The exact material source could not be confirmed. Its saved copy remains retained.',
    );
  if (v.status === 'draft') {
    if (
      v.submissionId !== null ||
      v.receipt !== null ||
      v.canStartCurrent ||
      ((v.conflict ||
        !v.currentTarget ||
        !sameProjectMaterialTransitionTarget(v.target, v.currentTarget)) &&
        (v.canSave || v.canSubmit)) ||
      (v.canSubmit &&
        (!v.canSave ||
          !v.values ||
          !v.values.action ||
          !v.actions.includes(v.values.action) ||
          !projectMaterialTransitionCommand(
            v.projectId,
            v.target,
            v.values,
            v.policy,
          )))
    )
      throw Error('The editable material source could not be confirmed.');
  } else if (
    !v.values ||
    !v.submissionId ||
    v.canSave ||
    v.canSubmit ||
    v.canStartFresh ||
    !projectMaterialTransitionOriginal(v.projectId, v.target, v.values) ||
    (v.status === 'done'
      ? !v.receipt ||
        v.receipt.projectId !== v.projectId ||
        v.receipt.materialId !== v.materialId ||
        v.receipt.submissionId !== v.submissionId ||
        !sameProjectMaterialTransitionTarget(v.receipt.target, v.target) ||
        !sameProjectMaterialTransitionForm(v.receipt.values, v.values)
      : v.receipt !== null) ||
    (['pending', 'sending', 'review'].includes(v.status) && v.canStartCurrent)
  )
    throw Error(
      'The immutable original material receipt could not be confirmed.',
    );
  if (
    v.canStartCurrent &&
    (!v.currentTarget ||
      (v.currentTarget.context === v.target.context &&
        v.currentTarget.version <= v.target.version))
  )
    throw Error(
      'A new current material source is required before another command.',
    );
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return core;
}
const historyItem = z
  .object({
    id: hash,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: projectMaterialTransitionTargetSchema,
    values: projectMaterialTransitionFormSchema,
  })
  .strict();
export const projectMaterialTransitionHistorySchema =
  projectMaterialTransitionIdentitySchema
    .extend({
      supported: z.literal(true),
      history: z
        .object({
          items: z.array(historyItem).max(4),
          next: projectMaterialTransitionCursorSchema.nullable(),
        })
        .strict(),
    })
    .strict();
export const projectMaterialTransitionSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            projectMaterialTransitionIdentitySchema
              .extend({ item: z.string().min(1).max(2000) })
              .strict(),
          )
          .max(4),
        next: projectMaterialTransitionCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
