import 'server-only';
import { revalidatePath } from 'next/cache';
import type { serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import { projectDailyReportCommandSchema } from '@business-os/core/project-daily-report';
import { decodeProjectSiteReportDatabaseReceipt } from '@business-os/core/universal-project-site-report';

export class ProjectSiteReportRpcError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ProjectSiteReportRpcError';
  }
}
export type ProjectSiteReportAuthority = Readonly<{
  client: Pick<Awaited<ReturnType<typeof serverServices>>['client'], 'rpc'>;
  organizationId: string;
}>;

export function refreshProjectSiteReportViews(projectId: string) {
  try {
    for (const suffix of ['', '/site', '/timeline', '/execution'])
      revalidatePath('/dashboard/projects/' + projectId + suffix);
  } catch {
    // A cache failure does not invalidate an exact committed receipt.
  }
}

/** The caller supplies its verified request-local authority. This executor has
 * no cookies, service-role credentials, generic CRUD path or fallback writer. */
export async function executeProjectSiteReport(
  input: unknown,
  submissionId: string,
  authority: ProjectSiteReportAuthority,
  mode: 'commit' | 'receipt',
) {
  const command = projectDailyReportCommandSchema.parse(input);
  const submission = z.uuid().parse(submissionId);
  const organizationId = z.uuid().parse(authority.organizationId);
  const method = z.enum(['commit', 'receipt']).parse(mode);
  const { data, error } = await authority.client.rpc(
    method === 'receipt'
      ? 'project_site_report_receipt_read'
      : 'project_site_report_commit',
    {
      p_org: organizationId,
      p_project: command.projectId,
      p_target: command.target,
      p_values: command.values,
      p_submission: submission,
    },
  );
  if (error) throw new ProjectSiteReportRpcError(error.message, error.code);
  if (method === 'receipt' && data === null) return null;
  let receipt;
  try {
    receipt = decodeProjectSiteReportDatabaseReceipt(
      data,
      organizationId,
      submission,
      command,
    );
  } catch {
    throw new Error(
      'This exact original daily report could not be confirmed. Its saved copy remains held.',
    );
  }
  refreshProjectSiteReportViews(command.projectId);
  return receipt;
}
