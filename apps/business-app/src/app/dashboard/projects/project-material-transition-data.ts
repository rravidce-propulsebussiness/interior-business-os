import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectMaterialTransitionSourceSchema,
  projectMaterialTransitionPolicySchema,
} from './project-material-transition-schema';
import {
  PROJECT_MATERIAL_TRANSITION_MAX_SOURCES,
  type ProjectMaterialTransitionAccess,
  type ProjectMaterialTransitionPolicy,
  type ProjectMaterialTransitionSource,
} from './project-material-transition-types';
import type { SiteRow } from './project-v2-data';
const unavailable =
  'Current material decisions, ordering authority and delivery state could not be confirmed.';
const contextSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    sources: z
      .array(projectMaterialTransitionSourceSchema)
      .max(PROJECT_MATERIAL_TRANSITION_MAX_SOURCES),
    policy: projectMaterialTransitionPolicySchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectMaterialTransitionContext = {
  access: ProjectMaterialTransitionAccess;
  sources: ProjectMaterialTransitionSource[];
  policy: ProjectMaterialTransitionPolicy | null;
  reason: string | null;
};
export function parseProjectMaterialTransitionContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectMaterialTransitionContext {
  const parsed = contextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = parsed.data;
  if (
    new Set(d.sources.map((s) => s.materialId)).size !== d.sources.length ||
    (!d.complete &&
      (d.can_submit || d.sources.length || d.policy !== null || !d.reason)) ||
    (d.complete && (d.policy === null || d.reason !== null)) ||
    (!d.can_submit && d.sources.length)
  )
    throw Error(unavailable);
  return {
    access: { schemaVersion: 1, complete: d.complete, submit: d.can_submit },
    sources: d.sources.sort((a, b) => a.materialId.localeCompare(b.materialId)),
    policy: d.policy,
    reason: d.reason,
  };
}
export async function loadProjectMaterialTransitionContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectMaterialTransitionContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const response = await client.rpc('project_material_transition_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      policy: null,
      reason: unavailable,
    };
  if (response.error) throw Error(unavailable);
  return parseProjectMaterialTransitionContext(
    response.data,
    organizationId,
    projectId,
  );
}
function numeric(value: unknown, places: number): string | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '')
    return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const exact = n.toFixed(places);
  return Number(exact) === n ? exact : null;
}
function optionalNumeric(value: unknown, places: number): string | null {
  if (value === null || value === undefined) return null;
  const result = numeric(value, places);
  if (result === null) throw Error(unavailable);
  return result;
}
/** The independent visible register must agree with each complete current source. */
export function coherentProjectMaterialTransitionSources(
  projectId: string,
  materials: readonly SiteRow[],
  context: ProjectMaterialTransitionContext,
): ProjectMaterialTransitionSource[] {
  if (!context.access.complete || !context.access.submit) return [];
  const rows = new Map(materials.map((m) => [m.id, m]));
  if (
    rows.size !== materials.length ||
    rows.size !== context.sources.length ||
    materials.some((m) => m.project_id && m.project_id !== projectId)
  )
    throw Error(unavailable);
  for (const source of context.sources) {
    const m = rows.get(source.materialId);
    if (
      !m ||
      m.item !== source.item ||
      numeric(m.quantity, 3) !== source.quantity ||
      m.unit !== source.unit ||
      m.status !== source.status ||
      m.source !== source.source ||
      m.vendor_reference !== source.reference
    )
      throw Error(unavailable);
    for (const [field, key] of [
      ['expected_delivery_date', 'deliveryDate'],
      ['expected_delivery_window', 'deliveryWindow'],
      ['decision_note', 'decisionNote'],
      ['marketplace_order_id', 'marketplaceOrderId'],
      ['marketplace_status', 'marketplaceStatus'],
    ] as const)
      if (field in m && (m[field] ?? null) !== source[key])
        throw Error(unavailable);
    if (
      'order_amount' in m &&
      optionalNumeric(m.order_amount, 2) !== source.orderAmount
    )
      throw Error(unavailable);
    if (
      'received_quantity' in m &&
      optionalNumeric(m.received_quantity, 3) !== source.receivedQuantity
    )
      throw Error(unavailable);
  }
  return context.sources;
}
