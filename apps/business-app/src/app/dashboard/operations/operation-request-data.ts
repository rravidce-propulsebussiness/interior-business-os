import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationRequestSourceSchema,
  operationRequestLocationSchema,
  operationRequestMaterialSchema,
} from './operation-request-schema';
import {
  OPERATION_REQUEST_MAX_CHOICES,
  OPERATION_REQUEST_MAX_SOURCES,
  type OperationRequestContext,
} from './operation-request-types';

const unavailable =
  'The current request source and complete project choices could not be confirmed.';
const schema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    creation: operationRequestSourceSchema.nullable(),
    sources: z
      .array(operationRequestSourceSchema)
      .max(OPERATION_REQUEST_MAX_SOURCES),
    choices: z
      .object({
        stores: z
          .array(operationRequestLocationSchema)
          .max(OPERATION_REQUEST_MAX_CHOICES),
        sites: z
          .array(operationRequestLocationSchema)
          .max(OPERATION_REQUEST_MAX_CHOICES),
        materials: z
          .array(operationRequestMaterialSchema)
          .max(OPERATION_REQUEST_MAX_CHOICES),
      })
      .strict(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
const unique = (ids: readonly string[]) => new Set(ids).size === ids.length;
export function parseOperationRequestContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): OperationRequestContext {
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = parsed.data;
  const { stores, sites, materials } = d.choices;
  const hasChoices = stores.length + sites.length + materials.length > 0;
  if (
    !unique(d.sources.map((s) => s.target.requestId ?? '')) ||
    !unique([...stores, ...sites].map((s) => s.id)) ||
    !unique(materials.map((m) => m.id)) ||
    !unique(materials.map((m) => m.conversionId)) ||
    stores.some((s) => s.kind === 'project_site' || s.projectId !== null) ||
    sites.some((s) => s.kind !== 'project_site' || s.projectId !== projectId) ||
    d.sources.some((s) => s.status === 'new' || s.target.requestId === null) ||
    (!d.complete &&
      (d.can_submit ||
        d.creation ||
        d.sources.length ||
        hasChoices ||
        !d.reason)) ||
    (d.complete &&
      (d.reason !== null ||
        d.creation?.status !== 'new' ||
        d.can_submit !==
          Boolean(
            d.creation.actions.length ||
            d.sources.some((s) => s.actions.length),
          ))) ||
    (d.creation?.actions.includes('request_create') &&
      (!stores.length || !sites.length || !materials.length))
  )
    throw Error(unavailable);
  return {
    access: {
      schemaVersion: 1,
      complete: d.complete,
      view: true,
      submit: d.can_submit,
    },
    creation: d.creation,
    sources: d.sources,
    choices: d.choices,
    reason: d.reason,
  };
}
export async function loadOperationRequestContext(
  organizationId: string,
  projectId: string,
): Promise<OperationRequestContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const result = await client.rpc('operation_request_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (result.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
      creation: null,
      sources: [],
      choices: { stores: [], sites: [], materials: [] },
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationRequestContext(result.data, organizationId, projectId);
}
