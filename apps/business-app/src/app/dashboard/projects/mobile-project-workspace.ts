import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { projectWorkspace } from './project-v2-data';
import { loadProjectClientAccess } from './project-client-access-data';

/** One already-authorized project per transfer. Background reads must never
 * initialize timeline stages, bind payment requests or issue financial actions. */
export async function loadProjectWorkspace(
  userId: string,
  organizationId: string,
  projectId: string,
) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(projectId))
    return null;
  const current = async () => {
    const context = await activeOrganization();
    return (
      context?.userId === userId && context.organizationId === organizationId
    );
  };
  if (!(await current())) return null;
  const data = await projectWorkspace(projectId, false, { readOnly: true });
  if (data.org !== organizationId || data.project.id !== projectId) return null;
  const clientAccess = await loadProjectClientAccess({
    projectId,
    customerId: data.project.customerId,
    organizationId,
  });
  if (!(await current())) return null;
  return {
    access: {
      projectId,
      organizationId,
      payments: data.permissions.payments,
      permissions: data.permissions,
      role: data.site?.role ?? '',
      manageSite: data.site?.canManage ?? false,
      qualityReview: data.stageQc?.canReview ?? false,
      materialApproval: data.materialAccess?.canApprove ?? false,
    },
    details: [{ id: projectId, data, clientAccess }],
  };
}
