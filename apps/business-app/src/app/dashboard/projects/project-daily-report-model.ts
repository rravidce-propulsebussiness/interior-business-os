import { z } from 'zod';
import {
  projectDailyReportCommandSchema,
  projectDailyReportPolicySchema,
  projectDailyReportTargetSchema,
} from './project-daily-report-schema';
export { newProjectDailyReportForm } from './project-daily-report-schema';
import type {
  ProjectDailyReportAccess,
  ProjectDailyReportForm,
  ProjectDailyReportPolicy,
  ProjectDailyReportReceipt,
  ProjectDailyReportTarget,
} from './project-daily-report-types';
import { PROJECT_DAILY_REPORT_FIELDS } from './project-daily-report-types';
export { PROJECT_DAILY_REPORT_FIELDS } from './project-daily-report-types';
const accessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
export type ProjectDailyReportIndex = {
  projectId: string;
  organizationId: string;
  projectTitle: string;
  access: ProjectDailyReportAccess | null;
  target: ProjectDailyReportTarget | null;
  policy: ProjectDailyReportPolicy | null;
  message: string;
};
export type ProjectDailyReportSelection = {
  projectId: string;
  target: ProjectDailyReportTarget;
  policy: ProjectDailyReportPolicy;
  submit: boolean;
  scope: string;
};
export type ProjectDailyReportView = {
  supported: true;
  projectId: string;
  target: ProjectDailyReportTarget;
  currentTarget: ProjectDailyReportTarget | null;
  policy: ProjectDailyReportPolicy | null;
  token: string;
  values: ProjectDailyReportForm | null;
  currentValues: ProjectDailyReportForm;
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: ProjectDailyReportReceipt | null;
};
export function projectDailyReportIndex({
  projectId,
  organizationId,
  access,
  target,
  policy,
  reason,
  projectTitle,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectDailyReportAccess | undefined;
  target?: ProjectDailyReportTarget | null | undefined;
  policy?: ProjectDailyReportPolicy | null | undefined;
  reason?: string | null | undefined;
  projectTitle?: string | null | undefined;
}): ProjectDailyReportIndex | null {
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success
  )
    return null;
  const title =
    typeof projectTitle === 'string' &&
    Array.from(projectTitle).length >= 1 &&
    Array.from(projectTitle).length <= 200 &&
    Array.from(projectTitle).every((c) => {
      const point = c.codePointAt(0)!;
      return point !== 0 && !(point >= 0xd800 && point <= 0xdfff);
    })
      ? projectTitle
      : projectId;
  const result: ProjectDailyReportIndex = {
    projectId,
    organizationId,
    projectTitle: title,
    access: null,
    target: null,
    policy: null,
    message:
      reason ||
      'Current daily report access is incomplete. Sync and reopen this exact project.',
  };
  const grant = accessSchema.safeParse(access);
  const source =
    target == null ? null : projectDailyReportTargetSchema.safeParse(target);
  const dates =
    policy == null ? null : projectDailyReportPolicySchema.safeParse(policy);
  if (
    !grant.success ||
    !grant.data.complete ||
    (source && !source.success) ||
    !dates?.success ||
    (grant.data.submit && (!source?.success || !dates?.success))
  )
    return result;
  return {
    ...result,
    access: grant.data,
    target: source?.success ? source.data : null,
    policy: dates?.success ? dates.data : null,
    message:
      reason ||
      (grant.data.submit
        ? ''
        : 'Daily reports are read-only with current project access.'),
  };
}
export function selectProjectDailyReport(
  index: ProjectDailyReportIndex | null,
  projectId: string,
): ProjectDailyReportSelection | null {
  if (
    !index ||
    index.projectId !== projectId ||
    !index.access ||
    !index.target ||
    !index.policy
  )
    return null;
  return {
    projectId,
    target: index.target,
    policy: index.policy,
    submit: index.access.submit,
    // Project display names and other reports do not replace this independent draft.
    scope: JSON.stringify([
      projectId,
      index.organizationId,
      index.access,
      index.target,
      index.policy,
    ]),
  };
}
export function sameProjectDailyReportTarget(
  a: ProjectDailyReportTarget,
  b: ProjectDailyReportTarget,
): boolean {
  return a.context === b.context;
}
export function sameProjectDailyReportPolicy(
  a: ProjectDailyReportPolicy | null,
  b: ProjectDailyReportPolicy | null,
): boolean {
  return a === null || b === null
    ? a === b
    : a.today === b.today && a.minDate === b.minDate && a.maxDate === b.maxDate;
}
export function sameProjectDailyReportForm(
  a: ProjectDailyReportForm | null,
  b: ProjectDailyReportForm | null,
): boolean {
  return a === null || b === null
    ? a === b
    : PROJECT_DAILY_REPORT_FIELDS.every((key) => a[key] === b[key]);
}
export function projectDailyReportCommand(
  projectId: string,
  target: ProjectDailyReportTarget,
  values: ProjectDailyReportForm,
) {
  const result = projectDailyReportCommandSchema.safeParse({
    operation: 'site_report',
    projectId,
    target,
    values,
  });
  return result.success ? result.data : null;
}
export function projectDailyReportDateAllowed(
  form: ProjectDailyReportForm,
  policy: ProjectDailyReportPolicy | null,
): boolean {
  return (
    !!policy &&
    form.report_date >= policy.minDate &&
    form.report_date <= policy.maxDate
  );
}
export function canEditProjectDailyReport(
  view: ProjectDailyReportView | null,
  selection: ProjectDailyReportSelection | null,
): boolean {
  return (
    !!view &&
    !!selection?.submit &&
    view.projectId === selection.projectId &&
    view.status === 'draft' &&
    !view.conflict &&
    view.canSave &&
    !!view.currentTarget &&
    sameProjectDailyReportTarget(view.target, selection.target) &&
    sameProjectDailyReportTarget(view.currentTarget, selection.target) &&
    sameProjectDailyReportPolicy(view.policy, selection.policy)
  );
}
export function canSubmitProjectDailyReport(
  view: ProjectDailyReportView | null,
  selection: ProjectDailyReportSelection | null,
  form: ProjectDailyReportForm,
): boolean {
  return (
    canEditProjectDailyReport(view, selection) &&
    !!view?.canSubmit &&
    sameProjectDailyReportForm(view.values, form) &&
    !!projectDailyReportCommand(view.projectId, view.target, form) &&
    projectDailyReportDateAllowed(form, selection?.policy ?? null)
  );
}
