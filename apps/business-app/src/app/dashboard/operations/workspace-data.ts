import type { Section } from './sections';
import { operationsPermissions } from '@business-os/core/operations';
import { operationsServices } from './service';
import { collectRegister } from './collect-register';
import { canUseOperations } from './access';

export async function loadRegister(
  entity: Section,
  userId: string,
  organizationId: string,
) {
  const s = await operationsServices(operationsPermissions[entity]);
  if (
    s.context.userId !== userId ||
    s.context.organizationId !== organizationId
  )
    return null;
  const records = await collectRegister((page) =>
    s.operations.search(entity, {}, page),
  );
  const fresh =
    await s.authorization.requireOrganizationMembership(organizationId);
  if (
    fresh.userId !== userId ||
    fresh.organizationId !== organizationId ||
    !canUseOperations(fresh, operationsPermissions[entity])
  )
    return null;
  return {
    entity,
    records,
    directoryComplete: true,
    ...(entity === 'project_milestones'
      ? {
          actions: {
            milestoneProgress: canUseOperations(fresh, 'milestone.manage'),
          },
        }
      : entity === 'project_tasks'
        ? {
            actions: {
              siteNote: canUseOperations(fresh, 'task.manage'),
              taskProgress: canUseOperations(fresh, 'task.manage'),
            },
          }
        : {}),
  };
}
