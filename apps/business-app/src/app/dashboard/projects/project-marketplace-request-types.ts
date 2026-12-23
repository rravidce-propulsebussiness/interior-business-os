/** Supplier requests acknowledge neither seller acceptance nor payment/delivery. */
export const PROJECT_MARKETPLACE_REQUEST_MAX_VERSION = 2147483646;
export const PROJECT_MARKETPLACE_REQUEST_MAX_SOURCES = 250;
export const PROJECT_MARKETPLACE_REQUEST_MAX_OFFERS = 100;
export const PROJECT_MARKETPLACE_MATERIAL_UNITS = [
  'bags',
  'kg',
  'tonnes',
  'litres',
  'nos',
  'sqft',
  'sqm',
  'cft',
  'cum',
  'yards',
  'metres',
  'feet',
] as const;

export type ProjectMarketplaceRequestAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
};
export type ProjectMarketplaceRequestTarget = {
  materialId: string;
  item: string;
  /** Canonical positive decimal with exactly three fractional digits. */
  quantity: string;
  unit: (typeof PROJECT_MARKETPLACE_MATERIAL_UNITS)[number];
  context: string;
  version: number;
};
export type ProjectMarketplaceRequestSource = ProjectMarketplaceRequestTarget;
export type ProjectMarketplaceRequestOffer = {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  /** Canonical positive decimal with exactly two fractional digits. */
  price: string;
  minQuantity: string;
  currency: string;
  sellerId: string;
  sellerOrganizationId: string;
  sellerName: string;
  context: string;
  version: number;
};
export type ProjectMarketplaceRequestForm = {
  offer: ProjectMarketplaceRequestOffer | null;
};
export type ProjectMarketplaceRequestCommand = {
  operation: 'marketplace_request';
  projectId: string;
  target: ProjectMarketplaceRequestTarget;
  values: { offer: ProjectMarketplaceRequestOffer };
};
export type ProjectMarketplaceRequestReceipt = {
  ok: true;
  operation: 'marketplace_request';
  projectId: string;
  materialId: string;
  orderId: string;
  submissionId: string;
  target: ProjectMarketplaceRequestTarget;
  offer: ProjectMarketplaceRequestOffer;
  total: string;
  /** The original acknowledgment, never the seller's current decision. */
  status: 'requested';
};
