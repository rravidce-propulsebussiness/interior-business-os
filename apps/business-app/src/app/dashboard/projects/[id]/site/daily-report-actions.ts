'use server';
import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectDailyReportCommandSchema,
  projectDailyReportDatabaseReceiptSchema,
} from '../../project-daily-report-schema';
import type { ProjectDailyReportReceipt } from '../../project-daily-report-types';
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
    const { data, error } = await services.client.rpc(
      lookup
        ? 'project_site_report_receipt_read'
        : 'project_site_report_commit',
      {
        p_org: active.organizationId,
        p_project: command.projectId,
        p_target: command.target,
        p_values: command.values,
        p_submission: submission,
      },
    );
    if (error) throw Error(error.message);
    if (lookup && data === null)
      return {
        ok: false,
        message:
          'No receipt has been confirmed for this original daily report. Its saved observations remain held.',
      };
    const receipt = projectDailyReportDatabaseReceiptSchema.safeParse(data);
    if (
      !receipt.success ||
      receipt.data.organization_id !== active.organizationId ||
      receipt.data.project_id !== command.projectId ||
      receipt.data.submission_id !== submission ||
      JSON.stringify(receipt.data.target) !== JSON.stringify(command.target) ||
      JSON.stringify(receipt.data.values) !== JSON.stringify(command.values)
    )
      return {
        ok: false,
        message:
          'This exact original daily report could not be confirmed. Its saved copy remains held.',
      };
    try {
      for (const suffix of ['', '/site', '/timeline', '/execution'])
        revalidatePath('/dashboard/projects/' + command.projectId + suffix);
    } catch {
      /* An acknowledged original report survives view-refresh failure. */
    }
    return {
      ok: true,
      operation: 'site_report',
      projectId: command.projectId,
      submissionId: submission,
      reportId: receipt.data.report_id,
      target: command.target,
      values: command.values,
    };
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
