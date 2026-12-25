import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationStockContextSchema,
  operationStockBytes,
  operationStockUuidSchema,
} from './operation-stock-schema';
import { operationStockEmptyChoices } from './operation-stock-model';
import {
  OPERATION_STOCK_FIELD_POLICY,
  OPERATION_STOCK_MAX_CONTEXT_BYTES,
  type OperationStockContext,
} from './operation-stock-types';

const unavailable =
  'The complete current stock records, balances and selected reference authority could not be confirmed.';
const transport = z
  .object({
    organization_id: operationStockUuidSchema,
    actor_id: operationStockUuidSchema,
    project_id: operationStockUuidSchema.nullable(),
    scope: z.unknown(),
    access: z.unknown(),
    fieldPolicy: z.unknown(),
    authorityContext: z.unknown(),
    bases: z.unknown(),
    choices: z.unknown(),
    reason: z.unknown(),
  })
  .strict();
export function parseOperationStockContext(
  value: unknown,
  organizationId: string,
  projectId: string | null,
  actorId?: string,
): OperationStockContext {
  if (operationStockBytes(value) > OPERATION_STOCK_MAX_CONTEXT_BYTES)
    throw Error(unavailable);
  const raw = transport.parse(value);
  if (
    raw.organization_id !== organizationId ||
    raw.project_id !== projectId ||
    (actorId !== undefined && raw.actor_id !== actorId)
  )
    throw Error(unavailable);
  return operationStockContextSchema.parse({
    organizationId,
    projectId,
    actorId: raw.actor_id,
    scope: raw.scope,
    access: raw.access,
    fieldPolicy: raw.fieldPolicy,
    authorityContext: raw.authorityContext,
    bases: raw.bases,
    choices: raw.choices,
    reason: raw.reason,
  });
}
export async function loadOperationStockContext(
  organizationId: string,
  projectId: string | null,
): Promise<OperationStockContext> {
  operationStockUuidSchema.parse(organizationId);
  operationStockUuidSchema.nullable().parse(projectId);
  const { client, user } = await pageServices();
  const result = await client.rpc('operation_stock_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      organizationId,
      projectId,
      actorId: user.id,
      scope:
        projectId === null
          ? { kind: 'company', projectId: null }
          : { kind: 'project', projectId },
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
      fieldPolicy: OPERATION_STOCK_FIELD_POLICY,
      authorityContext: null,
      bases: [],
      choices: operationStockEmptyChoices(),
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationStockContext(
    result.data,
    organizationId,
    projectId,
    user.id,
  );
}
