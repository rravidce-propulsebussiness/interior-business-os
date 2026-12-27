'use server';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import { projectDailyReportCommandSchema } from '../../project-daily-report-schema';
import type { ProjectDailyReportReceipt } from '../../project-daily-report-types';
import { executeProjectSiteReport } from '../../../../../lib/project-site-report-executor';
type Result = ProjectDailyReportReceipt | { ok: false; message: string };
async function reportReceipt(
  input: unknown,
  submissionId: string,
  lookup: boolean,
): Promise<Result> {
  try {
    const command = projectDailyReportCommandSchema.parse(input);
    const submission = z.uuid().parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    return (
      (await executeProjectSiteReport(
        command,
        submission,
        { client: services.client, organizationId: active.organizationId },
        lookup ? 'receipt' : 'commit',
      )) ?? {
        ok: false,
        message:
          'No receipt has been confirmed for this original daily report. Its saved observations remain held.',
      }
    );
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the original report fields. Raw observations remain saved.'
          : error instanceof Error
            ? error.message.slice(0, 300)
            : 'The original daily report could not be confirmed.',
    };
  }
}
export async function submitProjectDailyReport(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return reportReceipt(input, submissionId, false);
}
export async function lookupProjectDailyReport(
  input: unknown,
  submissionId: string,
): Promise<Result> {
  return reportReceipt(input, submissionId, true);
}
