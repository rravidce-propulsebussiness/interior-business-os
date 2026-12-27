import 'server-only';
import type { WorkspaceData } from './project-v2-data';
import type { ProjectMaterialOrderPermissionContext } from './project-material-order-permission-data';

/** The independent rich workspace must show the same eligible members and
 * ordering grants before a retained authority editor becomes available. */
export function coherentProjectMaterialOrderingAuthority(
  data: WorkspaceData,
  context: ProjectMaterialOrderPermissionContext,
): ProjectMaterialOrderPermissionContext {
  if (!context.access.complete || !context.access.submit) return context;
  const visible = data.site?.memberOptions ?? [];
  const grants = data.materialAccess?.grants ?? [];
  const members = new Set(visible.map((item) => item.id));
  if (
    !data.site?.canManage ||
    !context.source ||
    members.size !== visible.length ||
    new Set(grants.map((item) => item.userId)).size !== grants.length ||
    context.members.some(
      (member) =>
        !members.has(member.userId) ||
        member.canOrder !==
          grants.some(
            (grant) => grant.userId === member.userId && grant.canOrder,
          ),
    )
  )
    throw Error(
      'Current project ordering authority and eligible team could not be confirmed.',
    );
  return context;
}
