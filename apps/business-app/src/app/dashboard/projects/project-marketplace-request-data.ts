import 'server-only';

import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectMarketplaceRequestOfferSchema,
  projectMarketplaceRequestQuantitySchema,
  projectMarketplaceRequestTargetSchema,
} from './project-marketplace-request-schema';
import {
  PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS,
  PROJECT_MARKETPLACE_REQUEST_MAX_SOURCES,
  type ProjectMarketplaceRequestAccess,
  type ProjectMarketplaceRequestOffer,
  type ProjectMarketplaceRequestSource,
} from './project-marketplace-request-types';
import { marketplaceMaterialState } from './project-material-marketplace-policy';
import type { SiteRow, StageMarketplaceProduct } from './project-v2-data';

const unavailable =
  'Current material and supplier sources could not be confirmed.';
const schema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    sources: z
      .array(projectMarketplaceRequestTargetSchema)
      .max(PROJECT_MARKETPLACE_REQUEST_MAX_SOURCES),
    offers: z
      .array(projectMarketplaceRequestOfferSchema)
      .max(PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectMarketplaceRequestContext = {
  access: ProjectMarketplaceRequestAccess;
  sources: ProjectMarketplaceRequestSource[];
  offers: ProjectMarketplaceRequestOffer[];
  reason: string | null;
};
export function parseProjectMarketplaceRequestContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectMarketplaceRequestContext {
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw new Error(unavailable);
  const result = parsed.data;
  if (
    new Set(result.sources.map((s) => s.materialId)).size !==
      result.sources.length ||
    new Set(result.offers.map((o) => o.productId)).size !==
      result.offers.length ||
    new Set(result.offers.map((o) => o.currency)).size > 1 ||
    result.offers.some((o) => o.sellerOrganizationId === organizationId) ||
    (!result.complete && (result.can_submit || !result.reason)) ||
    (!result.can_submit &&
      (result.sources.length > 0 || result.offers.length > 0)) ||
    (result.complete && result.reason !== null)
  )
    throw new Error(unavailable);
  return {
    access: {
      schemaVersion: 1,
      complete: result.complete,
      submit: result.can_submit,
    },
    sources: result.sources.sort((a, b) =>
      a.materialId.localeCompare(b.materialId),
    ),
    offers: result.offers.sort((a, b) =>
      a.productId.localeCompare(b.productId),
    ),
    reason: result.reason,
  };
}
export async function loadProjectMarketplaceRequestContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectMarketplaceRequestContext> {
  if (
    !z.uuid().safeParse(organizationId).success ||
    !z.uuid().safeParse(projectId).success
  )
    throw new Error(unavailable);
  const { client } = await pageServices();
  const response = await client.rpc('project_marketplace_request_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      offers: [],
      reason: unavailable,
    };
  if (response.error) throw new Error(unavailable);
  return parseProjectMarketplaceRequestContext(
    response.data,
    organizationId,
    projectId,
  );
}
function quantity(value: unknown): string | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '')
    return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const exact = number.toFixed(3);
  return Number(exact) === number &&
    projectMarketplaceRequestQuantitySchema.safeParse(exact).success
    ? exact
    : null;
}
/** The independently loaded canonical material register must match all grants.
 * A hidden row, duplicate ID, pending order or changed quantity is not authority. */
export function coherentProjectMarketplaceRequestSources(
  projectId: string,
  materials: readonly SiteRow[],
  context: ProjectMarketplaceRequestContext,
): ProjectMarketplaceRequestSource[] {
  if (!context.access.complete || !context.access.submit) return [];
  const ids = new Set(materials.map((m) => m.id));
  if (
    ids.size !== materials.length ||
    materials.some((m) => m.project_id && m.project_id !== projectId)
  )
    throw new Error(unavailable);
  const eligible = materials.filter((m) => {
    const state = marketplaceMaterialState({
      id: m.id,
      item: String(m.item ?? ''),
      quantity: Number(m.quantity),
      unit: String(m.unit ?? ''),
      status: String(m.status ?? ''),
      source: String(m.source ?? ''),
      vendorReference: String(m.vendor_reference ?? ''),
      marketplaceStatus: String(m.marketplace_status ?? ''),
    });
    return (
      m.status === 'approved' &&
      quantity(m.quantity) !== null &&
      state !== 'pending' &&
      state !== 'accepted'
    );
  });
  const current = new Map(eligible.map((m) => [m.id, m]));
  if (
    current.size !== context.sources.length ||
    context.sources.some((source) => {
      const row = current.get(source.materialId);
      return (
        !row ||
        row.item !== source.item ||
        row.unit !== source.unit ||
        quantity(row.quantity) !== source.quantity
      );
    })
  )
    throw new Error(unavailable);
  return context.sources;
}
/** The richer catalog projection omits native generations but must still agree
 * with every displayed selected offer. Self-seller entries may be omitted. */
export function coherentProjectMarketplaceRequestOffers(
  offers: readonly StageMarketplaceProduct[],
  context: ProjectMarketplaceRequestContext,
): ProjectMarketplaceRequestOffer[] {
  if (!context.access.complete || !context.access.submit) return [];
  const current = new Map(offers.map((o) => [o.id, o]));
  if (
    current.size !== offers.length ||
    context.offers.some((offer) => {
      const row = current.get(offer.productId);
      return (
        !row ||
        row.name !== offer.name ||
        row.sku !== offer.sku ||
        row.unit !== offer.unit ||
        row.currency !== offer.currency ||
        row.seller !== offer.sellerName ||
        row.price !== Number(offer.price) ||
        row.minQuantity !== Number(offer.minQuantity)
      );
    })
  )
    throw new Error(unavailable);
  return context.offers;
}
