import { z } from 'zod';

// One portable copy of the established canonical report rules. Browser, native
// and server consumers retain the same raw strings and submission limits.
function retainedRawString(maxUnits: number) {
  return z.string().refine((value) => value.length <= maxUnits, {
    message:
      'This text exceeds the phone field limit. Its earlier saved copy remains retained.',
  });
}

/** Reports append independent observations. A project source has no report-row version. */
export const PROJECT_DAILY_REPORT_FIELDS = [
  'report_date',
  'worker_count',
  'completed_work',
  'tomorrow_plan',
  'tomorrow_workers',
  'blockers',
  'checks_done',
  'checks_required',
] as const;
export type ProjectDailyReportField =
  (typeof PROJECT_DAILY_REPORT_FIELDS)[number];
export type ProjectDailyReportForm = Record<ProjectDailyReportField, string>;
export type ProjectDailyReportAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};
/** The canonical site phase's durable generation, not an optimistic row version. */
export type ProjectDailyReportTarget = { context: string };
/** PostgreSQL's current date/window; separate from immutable submission identity. */
export type ProjectDailyReportPolicy = {
  today: string;
  minDate: string;
  maxDate: string;
};
export type ProjectDailyReportCommand = {
  operation: 'site_report';
  projectId: string;
  target: ProjectDailyReportTarget;
  values: ProjectDailyReportForm;
};
export type ProjectDailyReportReceipt = {
  ok: true;
  operation: 'site_report';
  projectId: string;
  submissionId: string;
  reportId: string;
  target: ProjectDailyReportTarget;
  values: ProjectDailyReportForm;
};

const uuid = z.uuid();
const date = z.iso.date().refine((value) => !value.startsWith('0000'));
const rawDateOrCount = retainedRawString(128);
const rawText = retainedRawString(16000);
export const projectDailyReportAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
export const projectDailyReportTargetSchema = z
  .object({ context: uuid.refine((value) => value === value.toLowerCase()) })
  .strict();
function nextDate(value: string, days: number): string {
  const result = new Date(value + 'T00:00:00Z');
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}
export const projectDailyReportPolicySchema = z
  .object({ today: date, minDate: date, maxDate: date })
  .strict()
  .refine(
    (value) =>
      nextDate(value.today, -7) === value.minDate &&
      nextDate(value.today, 1) === value.maxDate,
  );
export const projectDailyReportFormSchema = z
  .object({
    report_date: rawDateOrCount,
    worker_count: rawDateOrCount,
    completed_work: rawText,
    tomorrow_plan: rawText,
    tomorrow_workers: rawDateOrCount,
    blockers: rawText,
    checks_done: rawText,
    checks_required: rawText,
  })
  .strict();
/** int4 input accepts a sign, leading zeroes and ASCII whitespace. Preserve its
 * original spelling; only the canonical writer converts it to the stored count. */
export function projectDailyReportWorkers(value: string): number | null {
  if (!/^[\t\n\v\f\r ]*[+-]?[0-9]+[\t\n\v\f\r ]*$/.test(value)) return null;
  const count = Number(value);
  return Number.isInteger(count) && count >= 0 && count <= 10000 ? count : null;
}
function validText(value: string): boolean {
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    if (point === 0 || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}
export function projectDailyReportInputFits(
  value: ProjectDailyReportForm,
): boolean {
  if (!PROJECT_DAILY_REPORT_FIELDS.every((field) => validText(value[field])))
    return false;
  // jsonb emits one space after each of eight colons and seven commas.
  const input = Object.fromEntries(
    PROJECT_DAILY_REPORT_FIELDS.map((field) => [field, value[field]]),
  );
  return (
    new TextEncoder().encode(JSON.stringify(input)).byteLength + 15 <= 16000
  );
}
const trimmedLength = (value: string) =>
  Array.from(value.replace(/^ +| +$/g, '')).length;
/** Static canonical validation has no current-day dependency. Historical
 * receipt recovery must remain possible when the report window has aged out. */
export const projectDailyReportSubmissionSchema =
  projectDailyReportFormSchema.refine(
    (value) =>
      date.safeParse(value.report_date).success &&
      projectDailyReportWorkers(value.worker_count) !== null &&
      (value.tomorrow_workers === '' ||
        projectDailyReportWorkers(value.tomorrow_workers) !== null) &&
      trimmedLength(value.completed_work) >= 5 &&
      trimmedLength(value.completed_work) <= 5000 &&
      trimmedLength(value.tomorrow_plan) >= 5 &&
      trimmedLength(value.tomorrow_plan) <= 3000 &&
      Array.from(value.blockers).length <= 2000 &&
      Array.from(value.checks_done).length <= 3000 &&
      Array.from(value.checks_required).length <= 3000 &&
      projectDailyReportInputFits(value),
  );
export const projectDailyReportCommandSchema = z
  .object({
    operation: z.literal('site_report'),
    projectId: uuid,
    target: projectDailyReportTargetSchema,
    values: projectDailyReportSubmissionSchema,
  })
  .strict();
export const projectDailyReportReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('site_report'),
    projectId: uuid,
    submissionId: uuid,
    reportId: uuid,
    target: projectDailyReportTargetSchema,
    values: projectDailyReportSubmissionSchema,
  })
  .strict();
export const projectDailyReportDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    submission_id: uuid,
    report_id: uuid,
    target: projectDailyReportTargetSchema,
    values: projectDailyReportSubmissionSchema,
  })
  .strict();
export function newProjectDailyReportForm(
  policy?: ProjectDailyReportPolicy | null,
): ProjectDailyReportForm {
  return {
    report_date: policy?.today ?? '',
    worker_count: '0',
    completed_work: '',
    tomorrow_plan: '',
    tomorrow_workers: '',
    blockers: '',
    checks_done: '',
    checks_required: '',
  };
}
export function validateProjectDailyReportSubmission(
  value: unknown,
  policy?: ProjectDailyReportPolicy | null,
): ProjectDailyReportForm {
  const parsed = projectDailyReportSubmissionSchema.safeParse(value);
  if (!parsed.success)
    throw Error(
      'Check the report date, worker counts and daily work text. The original form remains saved.',
    );
  if (policy !== undefined) {
    const window = projectDailyReportPolicySchema.safeParse(policy);
    if (
      !window.success ||
      parsed.data.report_date < window.data.minDate ||
      parsed.data.report_date > window.data.maxDate
    )
      throw Error(
        'The selected date is outside the current server report window. Review the saved date before sending.',
      );
  }
  return parsed.data;
}

const unavailable =
  'Current daily-report permission, project source and server date window could not be confirmed.';
export const projectDailyReportContextSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    target: projectDailyReportTargetSchema.nullable(),
    policy: projectDailyReportPolicySchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectDailyReportContext = {
  access: ProjectDailyReportAccess;
  target: ProjectDailyReportTarget | null;
  policy: ProjectDailyReportPolicy | null;
  reason: string | null;
};
export function parseProjectDailyReportContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectDailyReportContext {
  const parsed = projectDailyReportContextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw Error(unavailable);
  const data = parsed.data;
  if (
    (!data.complete &&
      (data.can_submit ||
        data.target !== null ||
        data.policy !== null ||
        !data.reason)) ||
    (data.complete && (data.policy === null || data.reason !== null)) ||
    (data.can_submit && data.target === null)
  )
    throw Error(unavailable);
  return {
    access: {
      schemaVersion: 1,
      complete: data.complete,
      submit: data.can_submit,
    },
    target: data.target,
    policy: data.policy,
    reason: data.reason,
  };
}
