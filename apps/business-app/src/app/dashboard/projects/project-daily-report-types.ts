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
