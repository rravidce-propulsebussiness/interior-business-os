import 'server-only';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { createOperationsRepository } from '@business-os/database/operations';
import { z } from 'zod';
import { loadOperationStructureContext } from './operation-structure-data';
import {
  OPERATION_STRUCTURE_ENTITIES,
  type OperationStructureEntity,
} from './operation-structure-types';
import { canUseOperations } from './access';

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const entities = new Set<string>(OPERATION_STRUCTURE_ENTITIES);
const permissions = {
  work_packages: 'execution.view',
  project_milestones: 'milestone.view',
  project_tasks: 'task.view',
} as const;
type Context = NonNullable<Awaited<ReturnType<typeof activeOrganization>>>;
function authority(context: Context) {
  return JSON.stringify({
    user: context.userId,
    organization: context.organizationId,
    member: context.membershipId,
    status: context.membershipStatus,
    roles: (context.roles ?? [])
      .map((role) => JSON.stringify([role.id, role.name, role.branchId]))
      .sort(),
    grants: (context.grants ?? [])
      .map((grant) =>
        JSON.stringify([
          grant.permission,
          grant.scope.kind,
          grant.scope.kind === 'branch' ? grant.scope.branchId : '',
        ]),
      )
      .sort(),
    entitlements: [...(context.entitlements ?? [])].sort(),
  });
}

/** Entity/project authority is independent of the navigation directory and of
 * execution-plan or reference-choice visibility. A narrow current read grant
 * can therefore retain task or milestone original inspection after execution
 * permission is removed. */
export async function loadOperationStructureWorkspace(
  userId: string,
  organizationId: string,
  entity: OperationStructureEntity,
  projectId: string,
) {
  if (
    !entities.has(entity) ||
    ![userId, organizationId, projectId].every((id) => uuid.test(id))
  )
    return null;
  const before = await activeOrganization();
  if (before?.userId !== userId || before.organizationId !== organizationId)
    return null;
  const source = await loadOperationStructureContext(
    organizationId,
    projectId,
    entity,
  );
  if (source.entity !== entity || !source.access.view) return null;
  const { authorization } = await serverServices();
  // activeOrganization is request-cached; re-read current membership rather
  // than renewing a cached grant after the canonical source read.
  const after =
    await authorization.requireOrganizationMembership(organizationId);
  if (!after || authority(after) !== authority(before)) return null;
  return { organizationId, projectId, ...source };
}

const projectPageSchema = z
  .object({
    rows: z
      .array(
        z
          .object({
            id: z.string().regex(uuid),
            label: z.string().min(1).max(2000),
          })
          .strict(),
      )
      .max(25),
    page: z.number().int().positive(),
    has_more: z.boolean(),
  })
  .strict();

/** Minimal creation navigation only. Project/plan authoring still requires the
 * selected entity's own independently authorized complete source module. */
export async function loadOperationStructureProjects(
  userId: string,
  organizationId: string,
  entity: OperationStructureEntity,
) {
  if (
    !entities.has(entity) ||
    ![userId, organizationId].every((id) => uuid.test(id))
  )
    return null;
  const before = await activeOrganization();
  if (
    before?.userId !== userId ||
    before.organizationId !== organizationId ||
    !canUseOperations(before, permissions[entity]) ||
    !canUseOperations(before, 'execution.view')
  )
    return null;
  const { client, authorization } = await serverServices();
  const operations = createOperationsRepository(client, organizationId);
  const projects: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const next = projectPageSchema.parse(
      await operations.options('projects', undefined, '', page),
    );
    if (next.page !== page || (next.has_more && !next.rows.length))
      throw Error(
        'The current structure project directory changed during loading.',
      );
    for (const row of next.rows) {
      if (seen.has(row.id) || projects.length >= 250)
        throw Error('The complete structure project directory is unavailable.');
      seen.add(row.id);
      projects.push({ id: row.id, label: row.label });
    }
    if (!next.has_more) break;
  }
  const after =
    await authorization.requireOrganizationMembership(organizationId);
  if (!after || authority(after) !== authority(before)) return null;
  return {
    organizationId,
    entity,
    access: { schemaVersion: 1 as const, complete: true, view: true },
    projects,
  };
}
