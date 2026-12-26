import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectDailyReportPolicySchema,
  projectDailyReportTargetSchema,
} from './project-daily-report-schema';
import type {
  ProjectDailyReportAccess,
  ProjectDailyReportPolicy,
  ProjectDailyReportTarget,
} from './project-daily-report-types';
import type { WorkspaceData } from './project-v2-data';
const unavailable =
  'Current daily-report permission, project source and server date window could not be confirmed.';
const contextSchema = z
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
  const parsed = contextSchema.safeParse(value);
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
