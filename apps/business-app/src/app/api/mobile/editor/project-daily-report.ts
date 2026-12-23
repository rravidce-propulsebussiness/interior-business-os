import { z } from 'zod';
import {
  lookupProjectDailyReport,
  submitProjectDailyReport,
} from '../../../dashboard/projects/[id]/site/daily-report-actions';
import { projectDailyReportCommandSchema } from '../../../dashboard/projects/project-daily-report-schema';
import type { ProjectDailyReportReceipt } from '../../../dashboard/projects/project-daily-report-types';
export async function deliverProjectDailyReport(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<ProjectDailyReportReceipt | { ok: false; message: string }> {
  try {
    const command = projectDailyReportCommandSchema.parse(input);
    const submission = z.uuid().parse(submissionId);
    return z.boolean().parse(lookup)
      ? await lookupProjectDailyReport(command, submission)
      : await submitProjectDailyReport(command, submission);
  } catch {
    return {
      ok: false,
      message:
        'Check the original project, report date and daily observations. The saved form remains held.',
    };
  }
}
