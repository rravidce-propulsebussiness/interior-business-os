import { z } from 'zod';
import {
  compatibleProjectMarketplaceRequestOffer,
  projectMarketplaceRequestOfferSchema,
  projectMarketplaceRequestTargetSchema,
} from './project-marketplace-request-schema';
import {
  PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS,
  PROJECT_MARKETPLACE_REQUEST_MAX_SOURCES,
  type ProjectMarketplaceRequestAccess,
  type ProjectMarketplaceRequestForm,
  type ProjectMarketplaceRequestOffer,
  type ProjectMarketplaceRequestReceipt,
  type ProjectMarketplaceRequestSource,
  type ProjectMarketplaceRequestTarget,
} from './project-marketplace-request-types';

const accessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
export type ProjectMarketplaceRequestIndex = {
  projectId: string;
  organizationId: string;
  access: ProjectMarketplaceRequestAccess | null;
  sources: ReadonlyMap<string, ProjectMarketplaceRequestSource>;
  offers: readonly ProjectMarketplaceRequestOffer[];
  message: string;
};
export type ProjectMarketplaceRequestSelection = {
  projectId: string;
  materialId: string;
  target: ProjectMarketplaceRequestTarget;
  offers: readonly ProjectMarketplaceRequestOffer[];
  submit: boolean;
  scope: string;
};
export type ProjectMarketplaceRequestView = {
  supported: true;
  projectId: string;
  materialId: string;
  target: ProjectMarketplaceRequestTarget;
  currentTarget: ProjectMarketplaceRequestTarget | null;
  token: string;
  values: ProjectMarketplaceRequestForm | null;
  currentValues: { offer: null };
  offers: ProjectMarketplaceRequestOffer[];
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: ProjectMarketplaceRequestReceipt | null;
};

export function projectMarketplaceRequestIndex({
  projectId,
  organizationId,
  access,
  sources,
  offers,
  reason,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectMarketplaceRequestAccess | undefined;
  sources?: readonly ProjectMarketplaceRequestSource[] | undefined;
  offers?: readonly ProjectMarketplaceRequestOffer[] | undefined;
  reason?: string | null | undefined;
}): ProjectMarketplaceRequestIndex {
  const unavailable = (message: string): ProjectMarketplaceRequestIndex => ({
    projectId,
    organizationId,
    access: null,
    sources: new Map(),
    offers: [],
    message,
  });
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success
  )
    return unavailable(
      'Reopen this exact project before reviewing supplier requests.',
    );
  const grant = accessSchema.safeParse(access);
  const materials = z
    .array(projectMarketplaceRequestTargetSchema)
    .max(PROJECT_MARKETPLACE_REQUEST_MAX_SOURCES)
    .safeParse(sources);
  const suppliers = z
    .array(projectMarketplaceRequestOfferSchema)
    .max(PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS)
    .safeParse(offers);
  if (
    !grant.success ||
    !grant.data.complete ||
    !materials.success ||
    !suppliers.success ||
    new Set(materials.data.map((item) => item.materialId)).size !==
      materials.data.length ||
    new Set(suppliers.data.map((offer) => offer.productId)).size !==
      suppliers.data.length ||
    new Set(suppliers.data.map((offer) => offer.currency)).size > 1 ||
    suppliers.data.some(
      (offer) => offer.sellerOrganizationId === organizationId,
    ) ||
    (!grant.data.submit &&
      (materials.data.length > 0 || suppliers.data.length > 0)) ||
    (reason !== null && reason !== undefined)
  )
    return unavailable(
      typeof reason === 'string' && reason.length > 0 && reason.length <= 1000
        ? reason
        : 'Sync the complete current material and supplier sources before choosing an offer.',
    );
  return {
    projectId,
    organizationId,
    access: grant.data,
    sources: new Map(materials.data.map((item) => [item.materialId, item])),
    offers: suppliers.data,
    message: '',
  };
}

export function sameProjectMarketplaceRequestTarget(
  a: ProjectMarketplaceRequestTarget,
  b: ProjectMarketplaceRequestTarget,
): boolean {
  return (
    a.materialId === b.materialId &&
    a.item === b.item &&
    a.quantity === b.quantity &&
    a.unit === b.unit &&
    a.context === b.context &&
    a.version === b.version
  );
}

export function sameProjectMarketplaceRequestOffer(
  a: ProjectMarketplaceRequestOffer,
  b: ProjectMarketplaceRequestOffer,
): boolean {
  return (
    a.productId === b.productId &&
    a.name === b.name &&
    a.sku === b.sku &&
    a.unit === b.unit &&
    a.price === b.price &&
    a.minQuantity === b.minQuantity &&
    a.currency === b.currency &&
    a.sellerId === b.sellerId &&
    a.sellerOrganizationId === b.sellerOrganizationId &&
    a.sellerName === b.sellerName &&
    a.context === b.context &&
    a.version === b.version
  );
}

export function selectProjectMarketplaceRequest(
  index: ProjectMarketplaceRequestIndex | null,
  projectId: string,
  materialId: string,
): ProjectMarketplaceRequestSelection | null {
  if (!index?.access?.complete || index.projectId !== projectId) return null;
  const target = index.sources.get(materialId);
  if (!target) return null;
  const offers = index.offers.filter((offer) =>
    compatibleProjectMarketplaceRequestOffer(target, offer),
  );
  return {
    projectId,
    materialId,
    target,
    offers,
    submit: index.access.submit,
    scope: JSON.stringify([
      index.organizationId,
      projectId,
      target,
      offers,
      index.access.submit,
    ]),
  };
}

export function canEditProjectMarketplaceRequest(
  view: ProjectMarketplaceRequestView | null,
  selection: ProjectMarketplaceRequestSelection | null,
): boolean {
  return Boolean(
    view &&
    selection?.submit &&
    view.canSave &&
    !view.conflict &&
    view.status === 'draft' &&
    view.projectId === selection.projectId &&
    view.materialId === selection.materialId &&
    view.currentTarget &&
    sameProjectMarketplaceRequestTarget(view.target, selection.target) &&
    sameProjectMarketplaceRequestTarget(view.currentTarget, selection.target),
  );
}

export function currentProjectMarketplaceRequestOffers(
  view: ProjectMarketplaceRequestView | null,
  selection: ProjectMarketplaceRequestSelection | null,
): readonly ProjectMarketplaceRequestOffer[] {
  return view && selection
    ? selection.offers.filter((offer) =>
        view.offers.some((native) =>
          sameProjectMarketplaceRequestOffer(offer, native),
        ),
      )
    : [];
}

export function canSubmitProjectMarketplaceRequest(
  view: ProjectMarketplaceRequestView | null,
  selection: ProjectMarketplaceRequestSelection | null,
  form: ProjectMarketplaceRequestForm,
): boolean {
  const offer = form.offer;
  return Boolean(
    offer &&
    view?.canSubmit &&
    view.values?.offer &&
    canEditProjectMarketplaceRequest(view, selection) &&
    sameProjectMarketplaceRequestOffer(view.values.offer, offer) &&
    currentProjectMarketplaceRequestOffers(view, selection).some((current) =>
      sameProjectMarketplaceRequestOffer(current, offer),
    ),
  );
}

export function projectMarketplaceRequestOfferKey(
  offer: ProjectMarketplaceRequestOffer,
): string {
  return offer.productId + ':' + offer.context + ':' + offer.version;
}
