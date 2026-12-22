import { operationsPermissions } from '@business-os/core/operations';
import { operationsServices } from './service';
import { collectRegister } from './collect-register';

export async function loadRegister(
  entity:
    | 'project_milestones'
    | 'project_tasks'
    | 'project_inspections'
    | 'handover_records',
  userId: string,
  organizationId: string,
) {
  const s = await operationsServices(operationsPermissions[entity]);
  if (
    s.context.userId !== userId ||
    s.context.organizationId !== organizationId
  )
    return null;
  return {
    entity,
    records: await collectRegister((page) =>
      s.operations.search(entity, {}, page),
    ),
  };
}
