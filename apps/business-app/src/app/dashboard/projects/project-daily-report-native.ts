import { z } from 'zod';
import {
  newProjectDailyReportForm,
  projectDailyReportFormSchema,
  projectDailyReportPolicySchema,
  projectDailyReportReceiptSchema,
  projectDailyReportTargetSchema,
} from './project-daily-report-schema';
import {
  projectDailyReportCommand,
  projectDailyReportDateAllowed,
  sameProjectDailyReportForm,
  sameProjectDailyReportTarget,
  type ProjectDailyReportView,
} from './project-daily-report-model';
import type {
  ProjectDailyReportForm,
  ProjectDailyReportReceipt,
  ProjectDailyReportTarget,
} from './project-daily-report-types';

export const projectDailyReportHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const projectDailyReportCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
const submittedStatus = z.enum([
  'pending',
  'sending',
  'review',
  'done',
  'cancelled',
]);
export const projectDailyReportEntrySchema = z
  .object({
    key: z.uuid(),
    target: projectDailyReportTargetSchema,
    values: projectDailyReportFormSchema,
    status: submittedStatus,
    receipt: projectDailyReportReceiptSchema.nullable(),
    token: projectDailyReportHashSchema,
  })
  .strict();
export type ProjectDailyReportEntry = z.infer<
  typeof projectDailyReportEntrySchema
>;
const entryReplySchema = z
  .object({
    supported: z.literal(true),
    projectId: z.uuid(),
    entry: projectDailyReportEntrySchema,
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
const viewSchema = z
  .object({
    supported: z.literal(true),
    projectId: z.uuid(),
    target: projectDailyReportTargetSchema,
    currentTarget: projectDailyReportTargetSchema.nullable(),
    policy: projectDailyReportPolicySchema.nullable(),
    token: projectDailyReportHashSchema,
    values: projectDailyReportFormSchema.nullable(),
    currentValues: projectDailyReportFormSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: projectDailyReportReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
const copySchema = z
  .object({
    id: projectDailyReportHashSchema,
    status: z.enum([
      'draft',
      'pending',
      'sending',
      'review',
      'done',
      'cancelled',
    ]),
    target: projectDailyReportTargetSchema,
    values: projectDailyReportFormSchema,
    submissionId: z.uuid().nullable(),
    receipt: projectDailyReportReceiptSchema.nullable(),
  })
  .strict();
export const projectDailyReportHistorySchema = z
  .object({
    supported: z.literal(true),
    projectId: z.uuid(),
    history: z
      .object({
        items: z.array(copySchema).max(4),
        next: projectDailyReportCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectDailyReportSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            z
              .object({
                projectId: z.uuid(),
                projectTitle: z
                  .string()
                  .min(1)
                  .max(400)
                  .refine(
                    (value) =>
                      Array.from(value).length <= 200 &&
                      Array.from(value).every((c) => {
                        const point = c.codePointAt(0)!;
                        return (
                          point !== 0 && !(point >= 0xd800 && point <= 0xdfff)
                        );
                      }),
                  ),
              })
              .strict(),
          )
          .max(4),
        next: projectDailyReportCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const projectDailyReportUnavailable =
  'The original daily report or native capability could not be confirmed. All saved work-update text remains retained.';
export function originalProjectDailyReportReceipt(
  projectId: string,
  submission: string,
  target: ProjectDailyReportTarget,
  values: ProjectDailyReportForm,
  receipt: ProjectDailyReportReceipt | null,
): boolean {
  return (
    !!receipt &&
    receipt.projectId === projectId &&
    receipt.submissionId === submission &&
    sameProjectDailyReportTarget(receipt.target, target) &&
    sameProjectDailyReportForm(receipt.values, values)
  );
}
export function validProjectDailyReportOriginal(
  projectId: string,
  copy: {
    target: ProjectDailyReportTarget;
    values: ProjectDailyReportForm;
    status: string;
    submissionId: string | null;
    receipt: ProjectDailyReportReceipt | null;
  },
): boolean {
  if (copy.status === 'draft')
    return copy.submissionId === null && copy.receipt === null;
  if (
    !copy.submissionId ||
    !projectDailyReportCommand(projectId, copy.target, copy.values)
  )
    return false;
  return copy.status === 'done'
    ? originalProjectDailyReportReceipt(
        projectId,
        copy.submissionId,
        copy.target,
        copy.values,
        copy.receipt,
      )
    : copy.receipt === null;
}
export function decodeProjectDailyReportEntry(
  reply: unknown,
  projectId: string,
  key: string,
): ProjectDailyReportEntry {
  const parsed = entryReplySchema.safeParse(reply);
  if (
    !parsed.success ||
    parsed.data.projectId !== projectId ||
    parsed.data.entry.key !== key ||
    !validProjectDailyReportOriginal(projectId, {
      ...parsed.data.entry,
      submissionId: key,
    })
  )
    throw Error(projectDailyReportUnavailable);
  return parsed.data.entry;
}
export function decodeProjectDailyReportView(
  reply: unknown,
  projectId: string,
): ProjectDailyReportView {
  const parsed = viewSchema.safeParse(reply);
  if (!parsed.success || parsed.data.projectId !== projectId)
    throw Error(projectDailyReportUnavailable);
  const view = parsed.data;
  if (
    !sameProjectDailyReportForm(
      view.currentValues,
      newProjectDailyReportForm(view.policy),
    ) ||
    ((!view.currentTarget || !view.policy) &&
      (view.canSave ||
        view.canSubmit ||
        view.canStartCurrent ||
        view.canStartFresh ||
        !view.values))
  )
    throw Error(projectDailyReportUnavailable);
  if (view.status === 'draft') {
    if (
      view.submissionId ||
      view.receipt ||
      view.canStartCurrent ||
      (view.canSave &&
        (view.conflict ||
          !view.currentTarget ||
          !sameProjectDailyReportTarget(view.target, view.currentTarget))) ||
      (view.canStartFresh &&
        (!view.values ||
          !view.currentTarget ||
          sameProjectDailyReportTarget(view.target, view.currentTarget)))
    )
      throw Error(projectDailyReportUnavailable);
    if (
      view.canSubmit &&
      (!view.canSave ||
        !view.values ||
        !projectDailyReportCommand(projectId, view.target, view.values) ||
        !projectDailyReportDateAllowed(view.values, view.policy))
    )
      throw Error(projectDailyReportUnavailable);
  } else if (
    !view.values ||
    view.canSave ||
    view.canSubmit ||
    view.canStartFresh ||
    !validProjectDailyReportOriginal(projectId, {
      ...view,
      values: view.values,
    })
  )
    throw Error(projectDailyReportUnavailable);
  return view;
}
