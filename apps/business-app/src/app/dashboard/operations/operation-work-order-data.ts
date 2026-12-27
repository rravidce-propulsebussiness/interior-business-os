import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import { operationWorkOrderWorkspaceSchema } from './operation-work-order-model';
import type { OperationWorkOrderContext } from './operation-work-order-types';
const unavailable =
  'The complete current work order source and its authority could not be confirmed.';
const transport = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    actor_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    creation: z.unknown(),
    sources: z.unknown(),
    choices: z.unknown(),
    reason: z.unknown(),
  })
  .strict();
export function parseOperationWorkOrderContext(
  value: unknown,
  organizationId: string,
  projectId: string,
  actorId?: string,
): OperationWorkOrderContext {
  const raw = transport.parse(value);
  if (
    raw.organization_id !== organizationId ||
    raw.project_id !== projectId ||
    (actorId !== undefined && raw.actor_id !== actorId)
  )
    throw Error(unavailable);
  const result = operationWorkOrderWorkspaceSchema.parse({
    organizationId,
    projectId,
    actorId: raw.actor_id,
    access: {
      schemaVersion: 1,
      complete: raw.complete,
      view: true,
      submit: raw.can_submit,
    },
    creation: raw.creation,
    sources: raw.sources,
    choices: raw.choices,
    reason: raw.reason,
  });
  const { organizationId: org, projectId: project, ...context } = result;
  void org;
  void project;
  return context;
}
export async function loadOperationWorkOrderContext(
  organizationId: string,
  projectId: string,
): Promise<OperationWorkOrderContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client, user } = await pageServices();
  const result = await client.rpc('operation_work_order_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      actorId: user.id,
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
      creation: null,
      sources: [],
      choices: { plans: [], vendors: [], areas: [] },
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationWorkOrderContext(
    result.data,
    organizationId,
    projectId,
    user.id,
  );
}
