import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { projectWorkspace } from './project-v2-data';
import { loadProjectClientAccess } from './project-client-access-data';
import { loadProjectGateContext } from './project-gate-data';
import {
  coherentProjectSchedulePlans,
  loadProjectScheduleContext,
} from './project-schedule-data';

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
  const [before, gateBefore] = await Promise.all([
    loadProjectScheduleContext(organizationId, projectId),
    loadProjectGateContext(organizationId, projectId),
  ]);
  const data = await projectWorkspace(projectId, false, { readOnly: true });
  if (data.org !== organizationId || data.project.id !== projectId) return null;
  const clientAccess = await loadProjectClientAccess({
    projectId,
    customerId: data.project.customerId,
    organizationId,
  });
  const [schedule, gate] = await Promise.all([
    loadProjectScheduleContext(organizationId, projectId),
    loadProjectGateContext(organizationId, projectId),
  ]);
  if (JSON.stringify(before) !== JSON.stringify(schedule))
    throw new Error(
      'Project planning sources changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(gateBefore) !== JSON.stringify(gate))
    throw new Error(
      'Project gate-entry permission changed during the read. Retry the project refresh.',
    );
  if (!(await current())) return null;
  const itemPlans = coherentProjectSchedulePlans(
    data.stages,
    data.itemPlans,
    schedule,
  );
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
      schedule: schedule.access,
      gate: gate.access,
    },
    scheduleSources: schedule.sources,
    details: [{ id: projectId, data: { ...data, itemPlans }, clientAccess }],
  };
}
