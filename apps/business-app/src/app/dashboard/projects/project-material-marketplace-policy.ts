import type { StageMarketplaceProduct, WorkspaceData } from './project-v2-data';
import { stringValue } from './project-format';

const aliases: Record<string, string> = {
  ton: 'tonnes',
  mt: 'tonnes',
  tonne: 'tonnes',
  liter: 'litres',
  litre: 'litres',
  piece: 'nos',
  pieces: 'nos',
  number: 'nos',
  unit: 'nos',
  units: 'nos',
  pcs: 'nos',
  bag: 'bags',
  kilogram: 'kg',
  kilograms: 'kg',
  'square feet': 'sqft',
  'square foot': 'sqft',
  'square meters': 'sqm',
  'square metres': 'sqm',
  'cubic feet': 'cft',
  'cubic foot': 'cft',
  'cubic meters': 'cum',
  'cubic metres': 'cum',
  meter: 'metres',
  meters: 'metres',
  metre: 'metres',
  foot: 'feet',
  yard: 'yards',
};
export function normalizeMarketplaceUnit(unit: string): string {
  const normalized = unit.trim().toLowerCase();
  return aliases[normalized] ?? normalized;
}

export type MarketplaceMaterial = {
  id: string;
  item: string;
  quantity: number;
  unit: string;
  status: string;
  source: string;
  vendorReference: string;
  marketplaceStatus?: string;
};

/** A seller request is distinct from acceptance and physical delivery. */
export function marketplaceMaterialState(material: MarketplaceMaterial) {
  if (material.status === 'received') return 'received';
  if (
    material.status === 'ordered' ||
    material.marketplaceStatus === 'accepted'
  )
    return 'accepted';
  if (material.marketplaceStatus === 'requested') return 'pending';
  if (material.marketplaceStatus === 'rejected') return 'rejected';
  if (material.source === 'marketplace') {
    if (material.vendorReference.startsWith('Marketplace request rejected '))
      return 'rejected';
    if (material.vendorReference.startsWith('Marketplace request '))
      return 'pending';
  }
  return 'none';
}

export function compatibleMarketplaceOffers(
  material: Pick<MarketplaceMaterial, 'quantity' | 'unit'>,
  offers: readonly StageMarketplaceProduct[],
): StageMarketplaceProduct[] {
  const unit = normalizeMarketplaceUnit(material.unit);
  if (
    !unit ||
    !Number.isFinite(material.quantity) ||
    material.quantity <= 0 ||
    material.quantity > 1000000
  )
    return [];
  return offers.filter(
    (offer) =>
      normalizeMarketplaceUnit(offer.unit) === unit &&
      Number.isFinite(offer.minQuantity) &&
      offer.minQuantity > 0 &&
      material.quantity >= offer.minQuantity,
  );
}

/** Resolve the request from the current scoped project data, never an unverified
 * caller-supplied material. Authorization is checked again by the existing RPC.
 */
export function projectMaterialMarketplaceContext(
  data: Pick<
    WorkspaceData,
    'project' | 'site' | 'permissions' | 'materialAccess' | 'marketplaceOffers'
  >,
  materialId: string,
) {
  if (
    data.site?.stage !== 'execution' ||
    !data.materialAccess.canOrder ||
    !data.permissions.purchaseManage
  )
    return null;
  const row = data.site.materials.find(
    (material) => material.id === materialId,
  );
  if (!row || (row.project_id && row.project_id !== data.project.id))
    return null;
  const status = stringValue(row.status);
  const source = stringValue(row.source);
  if (
    status !== 'approved' &&
    !(source === 'marketplace' && ['ordered', 'received'].includes(status))
  )
    return null;
  const material: MarketplaceMaterial = {
    id: row.id,
    item: stringValue(row.item),
    quantity: Number(stringValue(row.quantity)),
    unit: stringValue(row.unit),
    status,
    source,
    vendorReference: stringValue(row.vendor_reference),
    marketplaceStatus: stringValue(row.marketplace_status),
  };
  return {
    projectId: data.project.id,
    material,
    offers: data.marketplaceOffers,
  };
}
