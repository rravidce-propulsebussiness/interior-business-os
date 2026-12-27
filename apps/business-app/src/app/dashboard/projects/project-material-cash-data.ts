import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectMaterialCashSourceSchema,
  projectMaterialCashPolicySchema,
} from './project-material-cash-schema';
import {
  PROJECT_MATERIAL_CASH_MAX_SOURCES,
  type ProjectMaterialCashAccess,
  type ProjectMaterialCashSource,
  type ProjectMaterialCashPolicy,
} from './project-material-cash-types';
import type { SiteRow } from './project-v2-data';
const unavailable =
  'Current supplier confirmation, direct cash settlement and ordering authority could not be confirmed.';
const schema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    sources: z
      .array(projectMaterialCashSourceSchema)
      .max(PROJECT_MATERIAL_CASH_MAX_SOURCES),
    policy: projectMaterialCashPolicySchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectMaterialCashContext = {
  access: ProjectMaterialCashAccess;
  sources: ProjectMaterialCashSource[];
  policy: ProjectMaterialCashPolicy | null;
  reason: string | null;
};
export function parseProjectMaterialCashContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectMaterialCashContext {
  const p = schema.safeParse(value);
  if (
    !p.success ||
    p.data.organization_id !== organizationId ||
    p.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = p.data;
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
export async function loadProjectMaterialCashContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectMaterialCashContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const r = await client.rpc('project_material_cash_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (r.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      policy: null,
      reason: unavailable,
    };
  if (r.error) throw Error(unavailable);
  return parseProjectMaterialCashContext(r.data, organizationId, projectId);
}
function numeric(value: unknown, places: number): string | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '')
    return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const exact = number.toFixed(places);
  return Number(exact) === number ? exact : null;
}
function optionalNumeric(value: unknown, places: number): string | null {
  if (value === null || value === undefined) return null;
  const result = numeric(value, places);
  if (result === null) throw Error(unavailable);
  return result;
}
/** A current cash source is eligible only in the same visible unpaid register. */
export function coherentProjectMaterialCashSources(
  projectId: string,
  materials: readonly SiteRow[],
  context: ProjectMaterialCashContext,
): ProjectMaterialCashSource[] {
  if (!context.access.complete || !context.access.submit) return [];
  const rows = new Map(materials.map((m) => [m.id, m]));
  if (
    rows.size !== materials.length ||
    materials.some((m) => m.project_id && m.project_id !== projectId)
  )
    throw Error(unavailable);
  for (const s of context.sources) {
    const m = rows.get(s.materialId);
    if (
      !m ||
      m.item !== s.item ||
      m.unit !== s.unit ||
      m.status !== s.status ||
      m.source !== s.source ||
      m.vendor_reference !== s.reference ||
      (m.homeowner_paid_amount !== null &&
        m.homeowner_paid_amount !== undefined) ||
      numeric(m.quantity, 3) !== s.quantity ||
      (m.marketplace_order_id ?? null) !== s.marketplaceOrderId
    )
      throw Error(unavailable);
    for (const [field, key] of [
      ['expected_delivery_date', 'deliveryDate'],
      ['expected_delivery_window', 'deliveryWindow'],
      ['decision_note', 'decisionNote'],
      ['marketplace_status', 'marketplaceStatus'],
    ] as const)
      if (field in m && (m[field] ?? null) !== s[key]) throw Error(unavailable);
    if (
      'order_amount' in m &&
      optionalNumeric(m.order_amount, 2) !== s.orderAmount
    )
      throw Error(unavailable);
    if (
      'received_quantity' in m &&
      optionalNumeric(m.received_quantity, 3) !== s.receivedQuantity
    )
      throw Error(unavailable);
  }
  return context.sources;
}
