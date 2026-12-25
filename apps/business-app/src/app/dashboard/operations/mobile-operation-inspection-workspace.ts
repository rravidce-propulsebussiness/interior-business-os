import 'server-only';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { createOperationsRepository } from '@business-os/database/operations';
import { z } from 'zod';
import { loadOperationInspectionContext } from './operation-inspection-data';
import { canUseOperations } from './access';

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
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

/** A project-scoped inspection source is independent of the execution dashboard,
 * stage QC, and first-page generic creation choices. The canonical RPC
 * supplies its complete inventory and action-specific authority together. */
export async function loadOperationInspectionWorkspace(
  userId: string,
  organizationId: string,
  projectId: string,
) {
  if (![userId, organizationId, projectId].every((id) => uuid.test(id)))
    return null;
  const before = await activeOrganization();
  if (before?.userId !== userId || before.organizationId !== organizationId)
    return null;
  const source = await loadOperationInspectionContext(
    organizationId,
    projectId,
  );
  if (
    !source.access.view ||
    source.organizationId !== organizationId ||
    source.projectId !== projectId ||
    source.actorId !== userId
  )
    return null;
  // activeOrganization is request-cached. Read membership independently after
  // the canonical inventory instead of renewing a cached permission snapshot.
  const { authorization } = await serverServices();
  const after =
    await authorization.requireOrganizationMembership(organizationId);
  if (!after || authority(after) !== authority(before)) return null;
  return source;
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

/** A small navigation directory for inspection creation. It exposes only labels
 * and identities from the canonical scoped choices RPC. It is never a read or
 * edit grant for an individual inspection; each project loads its own source. */
export async function loadOperationInspectionProjects(
  userId: string,
  organizationId: string,
) {
  if (![userId, organizationId].every((id) => uuid.test(id))) return null;
  const before = await activeOrganization();
  if (
    before?.userId !== userId ||
    before.organizationId !== organizationId ||
    !canUseOperations(before, 'inspection.view') ||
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
        'The current inspection project directory changed during loading.',
      );
    for (const row of next.rows) {
      if (seen.has(row.id) || projects.length >= 250)
        throw Error(
          'The complete inspection project directory is unavailable.',
        );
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
    access: { schemaVersion: 1 as const, complete: true, view: true },
    projects,
  };
}
