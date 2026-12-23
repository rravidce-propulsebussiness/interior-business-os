import {
  loadProjectMaterialTransitionContext,
  coherentProjectMaterialTransitionSources,
} from './project-material-transition-data';
import 'server-only';
import { loadProjectMaterialOrderPermissionContext } from './project-material-order-permission-data';
import {
  loadProjectMaterialCashContext,
  coherentProjectMaterialCashSources,
} from './project-material-cash-data';
import { coherentProjectMaterialOrderingAuthority } from './project-procurement-context-data';
import { activeOrganization } from '@business-os/auth/server';
import { projectWorkspace } from './project-v2-data';
import { loadProjectClientAccess } from './project-client-access-data';
import { loadProjectGateContext } from './project-gate-data';
import {
  coherentProjectStageFieldPhotos,
  coherentProjectStageFieldSources,
  loadProjectStageFieldContext,
} from './project-stage-field-data';
import {
  coherentProjectDailyReportContext,
  loadProjectDailyReportContext,
} from './project-daily-report-data';
import {
  coherentProjectStageQcPhotos,
  coherentProjectStageQcSources,
  loadProjectStageQcContext,
} from './project-stage-qc-data';
import {
  coherentProjectMarketplaceRequestOffers,
  coherentProjectMarketplaceRequestSources,
  loadProjectMarketplaceRequestContext,
} from './project-marketplace-request-data';
import {
  coherentProjectStageLifecycleSources,
  loadProjectStageLifecycleContext,
} from './project-stage-lifecycle-data';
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
  const [
    before,
    gateBefore,
    lifecycleBefore,
    marketplaceBefore,
    qcBefore,
    dailyBefore,
    fieldBefore,
    materialBefore,
    orderingBefore,
    cashBefore,
  ] = await Promise.all([
    loadProjectScheduleContext(organizationId, projectId),
    loadProjectGateContext(organizationId, projectId),
    loadProjectStageLifecycleContext(organizationId, projectId),
    loadProjectMarketplaceRequestContext(organizationId, projectId),
    loadProjectStageQcContext(organizationId, projectId),
    loadProjectDailyReportContext(organizationId, projectId),
    loadProjectStageFieldContext(organizationId, projectId),
    loadProjectMaterialTransitionContext(organizationId, projectId),
    loadProjectMaterialOrderPermissionContext(organizationId, projectId),
    loadProjectMaterialCashContext(organizationId, projectId),
  ]);
  const data = await projectWorkspace(projectId, false, {
    readOnly: true,
    requireComplete: true,
  });
  if (data.org !== organizationId || data.project.id !== projectId) return null;
  const clientAccess = await loadProjectClientAccess({
    projectId,
    customerId: data.project.customerId,
    organizationId,
  });
  const [
    schedule,
    gate,
    lifecycle,
    marketplace,
    qc,
    daily,
    field,
    material,
    ordering,
    cash,
  ] = await Promise.all([
    loadProjectScheduleContext(organizationId, projectId),
    loadProjectGateContext(organizationId, projectId),
    loadProjectStageLifecycleContext(organizationId, projectId),
    loadProjectMarketplaceRequestContext(organizationId, projectId),
    loadProjectStageQcContext(organizationId, projectId),
    loadProjectDailyReportContext(organizationId, projectId),
    loadProjectStageFieldContext(organizationId, projectId),
    loadProjectMaterialTransitionContext(organizationId, projectId),
    loadProjectMaterialOrderPermissionContext(organizationId, projectId),
    loadProjectMaterialCashContext(organizationId, projectId),
  ]);
  if (JSON.stringify(before) !== JSON.stringify(schedule))
    throw new Error(
      'Project planning sources changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(gateBefore) !== JSON.stringify(gate))
    throw new Error(
      'Project gate-entry permission changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(lifecycleBefore) !== JSON.stringify(lifecycle))
    throw new Error(
      'Project stage sources or permissions changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(marketplaceBefore) !== JSON.stringify(marketplace))
    throw new Error(
      'Project supplier sources, offers or permissions changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(qcBefore) !== JSON.stringify(qc))
    throw new Error(
      'Project QC sources, photo evidence or permissions changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(dailyBefore) !== JSON.stringify(daily))
    throw new Error(
      'Daily report source, permission or date window changed during the read. Retry the project refresh.',
    );
  if (!(await current())) return null;
  const dailyReport = coherentProjectDailyReportContext(data, daily);
  if (JSON.stringify(fieldBefore) !== JSON.stringify(field))
    throw new Error(
      'Project field sources, actions or photo evidence changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(materialBefore) !== JSON.stringify(material))
    throw new Error(
      'Project material sources, actions or delivery policy changed during the read. Retry the project refresh.',
    );
  const materialTransitionSources = coherentProjectMaterialTransitionSources(
    projectId,
    data.site?.materials ?? [],
    material,
  );
  if (JSON.stringify(orderingBefore) !== JSON.stringify(ordering))
    throw Error(
      'Project ordering authority or eligible members changed during the read. Retry the project refresh.',
    );
  if (JSON.stringify(cashBefore) !== JSON.stringify(cash))
    throw Error(
      'Direct supplier cash sources, authority or date policy changed during the read. Retry the project refresh.',
    );
  const materialOrdering = coherentProjectMaterialOrderingAuthority(
    data,
    ordering,
  );
  const materialCashSources = coherentProjectMaterialCashSources(
    projectId,
    data.site?.materials ?? [],
    cash,
  );
  const stageFieldSources = coherentProjectStageFieldSources(data, field);
  const stageFieldPhotos = coherentProjectStageFieldPhotos(
    data.site?.media ?? [],
    field,
  );
  const title = data.project.name;
  const titleCharacters = typeof title === 'string' ? Array.from(title) : [];
  const dailyReportProjectTitle =
    titleCharacters.length >= 1 &&
    titleCharacters.length <= 200 &&
    titleCharacters.every((character) => {
      const code = character.codePointAt(0)!;
      return code !== 0 && !(code >= 0xd800 && code <= 0xdfff);
    })
      ? title
      : null;
  const itemPlans = coherentProjectSchedulePlans(
    data.stages,
    data.itemPlans,
    schedule,
  );
  const lifecycleSources = coherentProjectStageLifecycleSources(
    data.stages,
    data.stageExecution,
    lifecycle,
  );
  const marketplaceRequestSources = coherentProjectMarketplaceRequestSources(
    projectId,
    data.site?.materials ?? [],
    marketplace,
  );
  const marketplaceRequestOffers = coherentProjectMarketplaceRequestOffers(
    data.marketplaceOffers,
    marketplace,
  );
  const stageQcSources = coherentProjectStageQcSources(data, qc);
  const stageQcPhotos = coherentProjectStageQcPhotos(
    data.site?.media ?? [],
    qc,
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
      lifecycle: lifecycle.access,
      marketplaceRequest: marketplace.access,
      stageQc: qc.access,
      dailyReport: dailyReport.access,
      stageField: field.access,
      materialTransition: material.access,
      materialOrderPermission: materialOrdering.access,
      materialCash: cash.access,
    },
    scheduleSources: schedule.sources,
    lifecycleSources,
    marketplaceRequestSources,
    marketplaceRequestOffers,
    marketplaceRequestReason: marketplace.reason,
    stageQcSources,
    stageQcPhotos,
    stageQcReason: qc.reason,
    dailyReportTarget: dailyReport.target,
    dailyReportPolicy: dailyReport.policy,
    dailyReportReason: dailyReport.reason,
    dailyReportProjectTitle,
    materialTransitionSources,
    materialTransitionPolicy: material.policy,
    materialTransitionReason: material.reason,
    materialOrderPermissionSource: materialOrdering.source,
    materialOrderPermissionMembers: materialOrdering.members,
    materialOrderPermissionReason: materialOrdering.reason,
    materialCashSources,
    materialCashPolicy: cash.policy,
    materialCashReason: cash.reason,
    stageFieldSources,
    stageFieldPhotos,
    stageFieldReason: field.reason,
    details: [{ id: projectId, data: { ...data, itemPlans }, clientAccess }],
  };
}
