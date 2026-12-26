import type { ProjectDailyReportCommand } from '../app/dashboard/projects/project-daily-report-types';
export const reportOrg = '11111111-1111-4111-8111-111111111111';
export const reportProject = '22222222-2222-4222-8222-222222222222';
export const reportActor = '33333333-3333-4333-8333-333333333333';
export const reportSubmission = '44444444-4444-4444-8444-444444444444';
export const reportId = '55555555-5555-4555-8555-555555555555';
export const reportOther = '66666666-6666-4666-8666-666666666666';
export const reportTarget = { context: 'abcdefab-1234-4123-8123-abcdefabcdef' };
export const reportPolicy = {
  today: '2026-12-23',
  minDate: '2026-12-16',
  maxDate: '2026-12-24',
};
export function reportCommand(): ProjectDailyReportCommand {
  return {
    operation: 'site_report',
    projectId: reportProject,
    target: { ...reportTarget },
    values: {
      report_date: '2026-12-23',
      worker_count: '  +0005\t',
      completed_work: '  Installed and inspected ground floor beams  ',
      tomorrow_plan: '  Check alignment and begin curing  ',
      tomorrow_workers: '',
      blockers: 'Waiting for alignment check',
      checks_done: 'Measured beam dimensions',
      checks_required: 'Engineer review',
    },
  };
}
export const reportDatabaseReceipt = (command = reportCommand()) => ({
  organization_id: reportOrg,
  project_id: command.projectId,
  submission_id: reportSubmission,
  report_id: reportId,
  target: command.target,
  values: command.values,
});
