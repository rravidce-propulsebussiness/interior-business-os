import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectMaterialOrderPermissionMemberSchema,
  projectMaterialOrderPermissionSourceSchema,
} from './project-material-order-permission-schema';
import {
  PROJECT_MATERIAL_ORDER_PERMISSION_MAX_MEMBERS,
  type ProjectMaterialOrderPermissionAccess,
  type ProjectMaterialOrderPermissionSource,
  type ProjectMaterialOrderPermissionMember,
} from './project-material-order-permission-types';
const unavailable =
  'Current ordering delegation and the complete eligible project team could not be confirmed.';
const schema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    source: projectMaterialOrderPermissionSourceSchema.nullable(),
    members: z
      .array(projectMaterialOrderPermissionMemberSchema)
      .max(PROJECT_MATERIAL_ORDER_PERMISSION_MAX_MEMBERS),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectMaterialOrderPermissionContext = {
  access: ProjectMaterialOrderPermissionAccess;
  source: ProjectMaterialOrderPermissionSource | null;
  members: ProjectMaterialOrderPermissionMember[];
  reason: string | null;
};
export function parseProjectMaterialOrderPermissionContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectMaterialOrderPermissionContext {
  const p = schema.safeParse(value);
  if (
    !p.success ||
    p.data.organization_id !== organizationId ||
    p.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = p.data;
  if (
    new Set(d.members.map((m) => m.userId)).size !== d.members.length ||
    (!d.complete &&
      (d.can_submit || d.source || d.members.length || !d.reason)) ||
    (d.complete &&
      (d.reason !== null ||
        (d.can_submit
          ? d.source === null
          : d.source !== null || d.members.length > 0))) ||
    (d.source?.submit && !d.members.length)
  )
    throw Error(unavailable);
  return {
    access: { schemaVersion: 1, complete: d.complete, submit: d.can_submit },
    source: d.source,
    members: d.members.sort((a, b) => a.userId.localeCompare(b.userId)),
    reason: d.reason,
  };
}
export async function loadProjectMaterialOrderPermissionContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectMaterialOrderPermissionContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const response = await client.rpc(
    'project_material_order_permission_context',
    { p_org: organizationId, p_project: projectId },
  );
  if (response.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      source: null,
      members: [],
      reason: unavailable,
    };
  if (response.error) throw Error(unavailable);
  return parseProjectMaterialOrderPermissionContext(
    response.data,
    organizationId,
    projectId,
  );
}
