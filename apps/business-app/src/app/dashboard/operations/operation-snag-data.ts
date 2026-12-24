import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationSnagContextSchema,
  operationSnagBytes,
  operationSnagUuidSchema,
} from './operation-snag-schema';
import { operationSnagEmptyChoices } from './operation-snag-model';
import {
  OPERATION_SNAG_FIELD_POLICY,
  OPERATION_SNAG_MAX_CONTEXT_BYTES,
  type OperationSnagContext,
} from './operation-snag-types';

const unavailable =
  'The complete current snag records and reference authority could not be confirmed.';
const transport = z
  .object({
    organization_id: operationSnagUuidSchema,
    project_id: operationSnagUuidSchema,
    actor_id: operationSnagUuidSchema,
    access: z.unknown(),
    fieldPolicy: z.unknown(),
    creation: z.unknown(),
    assignmentContext: z.unknown(),
    records: z.unknown(),
    choices: z.unknown(),
    reason: z.unknown(),
  })
  .strict();
export function parseOperationSnagContext(
  value: unknown,
  organizationId: string,
  projectId: string,
  actorId?: string,
): OperationSnagContext {
  if (operationSnagBytes(value) > OPERATION_SNAG_MAX_CONTEXT_BYTES)
    throw Error(unavailable);
  const raw = transport.parse(value);
  if (
    raw.organization_id !== organizationId ||
    raw.project_id !== projectId ||
    (actorId !== undefined && raw.actor_id !== actorId)
  )
    throw Error(unavailable);
  return operationSnagContextSchema.parse({
    organizationId,
    projectId,
    actorId: raw.actor_id,
    access: raw.access,
    fieldPolicy: raw.fieldPolicy,
    creation: raw.creation,
    assignmentContext: raw.assignmentContext,
    records: raw.records,
    choices: raw.choices,
    reason: raw.reason,
  });
}
export async function loadOperationSnagContext(
  organizationId: string,
  projectId: string,
): Promise<OperationSnagContext> {
  operationSnagUuidSchema.parse(organizationId);
  operationSnagUuidSchema.parse(projectId);
  const { client, user } = await pageServices();
  const result = await client.rpc('operation_snag_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      organizationId,
      projectId,
      actorId: user.id,
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
      fieldPolicy: OPERATION_SNAG_FIELD_POLICY,
      creation: null,
      assignmentContext: null,
      records: [],
      choices: operationSnagEmptyChoices(),
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationSnagContext(
    result.data,
    organizationId,
    projectId,
    user.id,
  );
}
