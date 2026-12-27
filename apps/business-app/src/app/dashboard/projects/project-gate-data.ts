import 'server-only';

import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import type { ProjectGateAccess } from './project-gate-types';

const unavailable =
  'Current project gate-entry permission could not be confirmed.';
const contextSchema = z
  .object({
    organizationId: z.uuid(),
    projectId: z.uuid(),
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.literal(true),
        submit: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type ProjectGateContext = { access: ProjectGateAccess };

export function parseProjectGateContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectGateContext {
  const parsed = contextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organizationId !== organizationId ||
    parsed.data.projectId !== projectId
  )
    throw new Error(unavailable);
  return { access: parsed.data.access };
}

/** A source read does not initialize site state or infer authority from a role
 * label. Temporary failures cannot renew a grant or become an absence result. */
export async function loadProjectGateContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectGateContext> {
  if (
    !z.uuid().safeParse(organizationId).success ||
    !z.uuid().safeParse(projectId).success
  )
    throw new Error(unavailable);
  const { client } = await pageServices();
  const response = await client.rpc('project_site_gate_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return { access: { schemaVersion: 1, complete: false, submit: false } };
  if (response.error) throw new Error(unavailable);
  return parseProjectGateContext(response.data, organizationId, projectId);
}
