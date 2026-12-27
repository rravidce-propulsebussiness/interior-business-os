import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import type { WorkspaceData } from './project-v2-data';
import {
  parseProjectDailyReportContext,
  type ProjectDailyReportContext,
} from '@business-os/core/project-daily-report';
export { parseProjectDailyReportContext } from '@business-os/core/project-daily-report';
export type { ProjectDailyReportContext } from '@business-os/core/project-daily-report';
const unavailable =
  'Current daily-report permission, project source and server date window could not be confirmed.';
/** No read creates site state, allocates a generation, or turns unknown into permission. */
export async function loadProjectDailyReportContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectDailyReportContext> {
  if (
    !z.uuid().safeParse(organizationId).success ||
    !z.uuid().safeParse(projectId).success
  )
    throw Error(unavailable);
  const { client } = await pageServices();
  const response = await client.rpc('project_site_report_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      target: null,
      policy: null,
      reason: unavailable,
    };
  if (response.error) throw Error(unavailable);
  return parseProjectDailyReportContext(
    response.data,
    organizationId,
    projectId,
  );
}
export function coherentProjectDailyReportContext(
  data: Pick<WorkspaceData, 'site'>,
  context: ProjectDailyReportContext,
): ProjectDailyReportContext {
  if (!context.access.complete) return context;
  const site = data.site;
  const canSubmit = Boolean(
    site &&
    site.stage === 'execution' &&
    (site.canManage ||
      site.role === 'manager' ||
      site.role === 'site_engineer'),
  );
  if (
    context.access.submit !== canSubmit ||
    (context.target !== null && (!site || site.stage === 'not_started')) ||
    (context.target === null && site && site.stage !== 'not_started')
  )
    throw Error(unavailable);
  return context;
}
