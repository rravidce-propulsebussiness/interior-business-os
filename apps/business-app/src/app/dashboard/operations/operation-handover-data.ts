import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationHandoverSourceSchema,
  operationHandoverTemplateSchema,
  operationHandoverReadinessSchema,
} from './operation-handover-schema';
import {
  OPERATION_HANDOVER_MAX_SOURCES,
  OPERATION_HANDOVER_MAX_TEMPLATES,
  type OperationHandoverContext,
} from './operation-handover-types';

const unavailable =
  'The complete current handover checklist, plan and readiness could not be confirmed.';
const schema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    creations: z
      .array(operationHandoverSourceSchema)
      .max(OPERATION_HANDOVER_MAX_SOURCES),
    sources: z
      .array(operationHandoverSourceSchema)
      .max(OPERATION_HANDOVER_MAX_SOURCES),
    templates: z
      .array(operationHandoverTemplateSchema)
      .max(OPERATION_HANDOVER_MAX_TEMPLATES),
    readiness: operationHandoverReadinessSchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
const unique = (values: string[]) => new Set(values).size === values.length;
export function parseOperationHandoverContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): OperationHandoverContext {
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = parsed.data;
  const all = [...d.creations, ...d.sources];
  if (
    !unique(all.map((s) => s.target.planId)) ||
    !unique(d.sources.map((s) => s.target.handoverId ?? '')) ||
    !unique(d.templates.map((t) => t.id)) ||
    d.creations.some(
      (s) => s.status !== 'new' || s.target.handoverId !== null,
    ) ||
    d.sources.some((s) => s.status === 'new' || s.target.handoverId === null) ||
    (!d.complete &&
      (d.can_submit ||
        all.length ||
        d.templates.length ||
        d.readiness ||
        !d.reason)) ||
    (d.complete &&
      (!d.readiness ||
        d.reason !== null ||
        d.can_submit !== all.some((s) => s.actions.length > 0))) ||
    all.some(
      (s) =>
        !d.readiness ||
        (Object.keys(s.readiness) as (keyof typeof s.readiness)[]).some(
          (k) => s.readiness[k] !== d.readiness![k],
        ),
    ) ||
    (d.creations.some((s) => s.actions.includes('handover_create')) &&
      !d.templates.length)
  )
    throw Error(unavailable);
  return {
    access: {
      schemaVersion: 1,
      view: true,
      complete: d.complete,
      submit: d.can_submit,
    },
    creations: d.creations,
    sources: d.sources,
    templates: d.templates,
    readiness: d.readiness,
    reason: d.reason,
  };
}
export async function loadOperationHandoverContext(
  organizationId: string,
  projectId: string,
): Promise<OperationHandoverContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const result = await client.rpc('operation_handover_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      access: { schemaVersion: 1, view: false, complete: false, submit: false },
      creations: [],
      sources: [],
      templates: [],
      readiness: null,
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationHandoverContext(result.data, organizationId, projectId);
}
