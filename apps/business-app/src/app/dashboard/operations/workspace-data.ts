import { operationDefinitions } from '@business-os/core/operations-command';
import type { Section } from './sections';
import { operationsPermissions } from '@business-os/core/operations';
import { operationsServices } from './service';
import { collectRegister, visible } from './collect-register';
import { registerFields } from './register-fields';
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
  const records = await collectRegister(
    (page) => s.operations.search(entity, {}, page),
    new Set([...visible, ...registerFields(entity)]),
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
    ...(entity === 'inventory_transactions'
      ? {
          actions: {
            stock: Object.entries(operationDefinitions)
              .filter(
                ([, definition]) =>
                  definition.group === 'stock' &&
                  canUseOperations(fresh, definition.permission),
              )
              .map(([action]) => action),
          },
        }
      : {}),
    ...(entity === 'project_snags'
      ? {
          actions: {
            snag: Object.entries(operationDefinitions)
              .filter(
                ([, definition]) =>
                  definition.group === 'snag' &&
                  canUseOperations(fresh, definition.permission),
              )
              .map(([action]) => action),
          },
        }
      : {}),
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
