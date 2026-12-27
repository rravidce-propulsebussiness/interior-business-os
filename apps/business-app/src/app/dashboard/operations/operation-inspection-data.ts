import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationInspectionContextSchema,
  operationInspectionBytes,
  operationInspectionUuidSchema,
} from './operation-inspection-schema';
import { operationInspectionEmptyChoices } from './operation-inspection-model';
import {
  OPERATION_INSPECTION_FIELD_POLICY,
  OPERATION_INSPECTION_MAX_CONTEXT_BYTES,
  type OperationInspectionContext,
} from './operation-inspection-types';

const unavailable =
  'The complete current inspection records, checklist and reference authority could not be confirmed.';
const transport = z
  .object({
    organization_id: operationInspectionUuidSchema,
    project_id: operationInspectionUuidSchema,
    actor_id: operationInspectionUuidSchema,
    access: z.unknown(),
    fieldPolicy: z.unknown(),
    creation: z.unknown(),
    records: z.unknown(),
    choices: z.unknown(),
    reason: z.unknown(),
  })
  .strict();
export function parseOperationInspectionContext(
  value: unknown,
  organizationId: string,
  projectId: string,
  actorId?: string,
): OperationInspectionContext {
  if (operationInspectionBytes(value) > OPERATION_INSPECTION_MAX_CONTEXT_BYTES)
    throw Error(unavailable);
  const raw = transport.parse(value);
  if (
    raw.organization_id !== organizationId ||
    raw.project_id !== projectId ||
    (actorId !== undefined && raw.actor_id !== actorId)
  )
    throw Error(unavailable);
  return operationInspectionContextSchema.parse({
    organizationId,
    projectId,
    actorId: raw.actor_id,
    access: raw.access,
    fieldPolicy: raw.fieldPolicy,
    creation: raw.creation,
    records: raw.records,
    choices: raw.choices,
    reason: raw.reason,
  });
}
export async function loadOperationInspectionContext(
  organizationId: string,
  projectId: string,
): Promise<OperationInspectionContext> {
  operationInspectionUuidSchema.parse(organizationId);
  operationInspectionUuidSchema.parse(projectId);
  const { client, user } = await pageServices();
  const result = await client.rpc('operation_inspection_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      organizationId,
      projectId,
      actorId: user.id,
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
      fieldPolicy: OPERATION_INSPECTION_FIELD_POLICY,
      creation: null,
      records: [],
      choices: operationInspectionEmptyChoices(),
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationInspectionContext(
    result.data,
    organizationId,
    projectId,
    user.id,
  );
}
