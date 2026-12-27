import 'server-only';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { createOperationsRepository } from '@business-os/database/operations';
import { z } from 'zod';
import { loadOperationStockContext } from './operation-stock-data';
import { canUseOperations } from './access';
import {
  operationStockBalancesSchema,
  operationStockBalanceResultSchema,
  operationStockScopesSchema,
  type OperationStockScopeDirectory,
} from './operation-stock-navigation';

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
function sameAccount(
  before: Context | null,
  userId: string,
  organizationId: string,
): before is Context {
  return (
    !!before &&
    before.userId === userId &&
    before.organizationId === organizationId
  );
}
function validAccount(userId: string, organizationId: string) {
  return uuid.test(userId) && uuid.test(organizationId);
}

/** Scope-specific source and recovery authority are independent of navigation. */
export async function loadOperationStockWorkspace(
  userId: string,
  organizationId: string,
  projectId: string | null,
) {
  if (
    !validAccount(userId, organizationId) ||
    (projectId !== null && !uuid.test(projectId))
  )
    return null;
  const before = await activeOrganization();
  if (!sameAccount(before, userId, organizationId)) return null;
  const source = await loadOperationStockContext(organizationId, projectId);
  if (
    !source.access.view ||
    source.organizationId !== organizationId ||
    source.actorId !== userId ||
    source.projectId !== projectId ||
    source.scope.projectId !== projectId ||
    source.scope.kind !== (projectId === null ? 'company' : 'project')
  )
    return null;
  const { authorization } = await serverServices();
  const after =
    await authorization.requireOrganizationMembership(organizationId);
  return after && authority(after) === authority(before) ? source : null;
}

const projectPage = z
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

export async function loadOperationStockScopes(
  userId: string,
  organizationId: string,
) {
  if (!validAccount(userId, organizationId)) return null;
  const before = await activeOrganization();
  if (
    !sameAccount(before, userId, organizationId) ||
    !canUseOperations(before, 'inventory.view')
  )
    return null;
  const { client, authorization } = await serverServices();
  const scopes: OperationStockScopeDirectory['scopes'] = [];
  if (canUseOperations(before, 'inventory.view_all'))
    scopes.push({
      scope: { kind: 'company', projectId: null },
      label: 'Company stock',
    });
  // The canonical navigation RPC requires execution.view. Stock sources and
  // original recovery do not inherit that unrelated lookup requirement.
  if (canUseOperations(before, 'execution.view')) {
    const operations = createOperationsRepository(client, organizationId);
    const seen = new Set<string>();
    for (let page = 1; ; page++) {
      const next = projectPage.parse(
        await operations.options('projects', undefined, '', page),
      );
      if (next.page !== page || (next.has_more && next.rows.length === 0))
        throw Error('The stock project directory changed during loading.');
      for (const row of next.rows) {
        if (seen.has(row.id) || seen.size >= 250)
          throw Error('The complete stock scope directory is unavailable.');
        seen.add(row.id);
        scopes.push({
          scope: { kind: 'project', projectId: row.id },
          label: row.label,
        });
      }
      if (!next.has_more) break;
    }
  }
  const after =
    await authorization.requireOrganizationMembership(organizationId);
  if (!after || authority(after) !== authority(before)) return null;
  return operationStockScopesSchema.parse({
    organizationId,
    actorId: userId,
    access: { schemaVersion: 1, complete: true, view: true },
    scopes,
  });
}

export async function loadOperationStockBalances(
  userId: string,
  organizationId: string,
  projectId: string | null,
  page: number,
) {
  if (
    !validAccount(userId, organizationId) ||
    (projectId !== null && !uuid.test(projectId)) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10000
  )
    return null;
  const before = await activeOrganization();
  if (
    !sameAccount(before, userId, organizationId) ||
    !canUseOperations(before, 'inventory.view')
  )
    return null;
  const { client, authorization } = await serverServices();
  const response = await createOperationsRepository(
    client,
    organizationId,
  ).balances(projectId ?? undefined, page);
  if (response.page !== page || response.page_size !== 25)
    throw Error('The current stock balance page could not be verified.');
  const result = operationStockBalanceResultSchema.parse({
    rows: response.rows,
    total: response.total,
    page: response.page,
  });
  const after =
    await authorization.requireOrganizationMembership(organizationId);
  if (!after || authority(after) !== authority(before)) return null;
  return operationStockBalancesSchema.parse({
    organizationId,
    actorId: userId,
    projectId,
    access: { schemaVersion: 1, complete: true, view: true },
    result,
    canConsume:
      projectId !== null && canUseOperations(after, 'inventory.consume'),
  });
}
