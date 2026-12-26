import type { ProjectDailyReportView } from './project-daily-report-model';
import { newProjectDailyReportForm } from './project-daily-report-schema';
import type {
  ProjectDailyReportForm,
  ProjectDailyReportReceipt,
} from './project-daily-report-types';
export const projectId = '11111111-1111-4111-8111-111111111111';
export const organizationId = '22222222-2222-4222-8222-222222222222';
export const target = { context: '33333333-3333-4333-8333-333333333333' };
export const reportId = '44444444-4444-4444-8444-444444444444';
export const submissionId = '55555555-5555-4555-8555-555555555555';
export const other = '66666666-6666-4666-8666-666666666666';
export const policy = {
  today: '2026-12-23',
  minDate: '2026-12-16',
  maxDate: '2026-12-24',
};
export const form = (): ProjectDailyReportForm => ({
  report_date: '2026-12-23',
  worker_count: '  +005 ',
  completed_work: '  Installed first floor beams  ',
  tomorrow_plan: '  Check alignment and begin curing  ',
  tomorrow_workers: '',
  blockers: '',
  checks_done: '  Beam dimensions checked  ',
  checks_required: 'Supervisor alignment check',
});
export const provider = () => ({
  projectId,
  organizationId,
  access: { schemaVersion: 1 as const, complete: true, submit: true },
  target: { ...target },
  policy: { ...policy },
  reason: null,
  projectTitle: 'Residence extension',
});
export const nativeView = (): ProjectDailyReportView => ({
  supported: true,
  projectId,
  target: { ...target },
  currentTarget: { ...target },
  policy: { ...policy },
  token: 'a'.repeat(64),
  values: form(),
  currentValues: newProjectDailyReportForm(policy),
  status: 'draft',
  conflict: false,
  message: '',
  canSave: true,
  canSubmit: true,
  canStartCurrent: false,
  canStartFresh: false,
  submissionId: null,
  receipt: null,
});
export const receipt = (values = form()): ProjectDailyReportReceipt => ({
  ok: true,
  operation: 'site_report',
  projectId,
  submissionId,
  reportId,
  target: { ...target },
  values,
});
export const doneView = (): ProjectDailyReportView => ({
  ...nativeView(),
  status: 'done',
  canSave: false,
  canSubmit: false,
  canStartCurrent: true,
  submissionId,
  receipt: receipt(),
});
