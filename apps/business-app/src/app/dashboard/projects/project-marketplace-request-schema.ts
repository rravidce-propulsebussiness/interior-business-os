import { z } from 'zod';
import {
  PROJECT_MARKETPLACE_MATERIAL_UNITS,
  PROJECT_MARKETPLACE_REQUEST_MAX_VERSION,
  type ProjectMarketplaceRequestOffer,
  type ProjectMarketplaceRequestTarget,
} from './project-marketplace-request-types';

const text = (min: number, max: number) =>
  z
    .string()
    .max(max * 2)
    .refine((value) => {
      const points = Array.from(value);
      return (
        points.length >= min &&
        points.length <= max &&
        points.every((c) => {
          const code = c.codePointAt(0)!;
          return code !== 0 && !(code >= 0xd800 && code <= 0xdfff);
        })
      );
    });
const context = z
  .string()
  .length(69)
  .refine(
    (value) =>
      value[36] === ':' &&
      z.uuid().safeParse(value.slice(0, 36)).success &&
      value === value.toLowerCase() &&
      /^[a-f0-9]{32}$/.test(value.slice(37)),
  );
const version = z
  .number()
  .int()
  .min(0)
  .max(PROJECT_MARKETPLACE_REQUEST_MAX_VERSION);
const decimal = (places: number, max: bigint) =>
  z
    .string()
    .max(30)
    .regex(new RegExp('^(0|[1-9][0-9]*)\\.[0-9]{' + places + '}$'))
    .refine((value) => {
      if (!new RegExp('^(0|[1-9][0-9]*)\\.[0-9]{' + places + '}$').test(value))
        return false;
      const units = BigInt(value.replace('.', ''));
      return units > 0n && units <= max;
    });
export const projectMarketplaceRequestQuantitySchema = decimal(3, 1000000000n);
export const projectMarketplaceRequestPriceSchema = decimal(2, 10000000000000n);
export const projectMarketplaceRequestTotalSchema = decimal(
  2,
  10000000000000000n,
);
export const projectMarketplaceRequestTargetSchema = z
  .object({
    materialId: z.uuid(),
    item: text(2, 200),
    quantity: projectMarketplaceRequestQuantitySchema,
    unit: z.enum(PROJECT_MARKETPLACE_MATERIAL_UNITS),
    context,
    version,
  })
  .strict();
export const projectMarketplaceRequestOfferSchema = z
  .object({
    productId: z.uuid(),
    name: text(2, 160),
    sku: text(1, 64),
    unit: text(1, 30),
    price: projectMarketplaceRequestPriceSchema,
    minQuantity: decimal(3, 99999999999999n),
    currency: z.string().regex(/^[A-Z]{3}$/),
    sellerId: z.uuid(),
    sellerOrganizationId: z.uuid(),
    sellerName: text(2, 150),
    context,
    version,
  })
  .strict();
export const projectMarketplaceRequestFormSchema = z
  .object({
    offer: projectMarketplaceRequestOfferSchema.nullable(),
  })
  .strict();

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
/** PostgreSQL lower(trim()) removes ASCII spaces, not every JS whitespace. */
export function normalizeProjectMarketplaceRequestUnit(value: string): string {
  const unit = value.replace(/^ +| +$/g, '').toLowerCase();
  return aliases[unit] ?? unit;
}
export function projectMarketplaceRequestTotal(
  quantity: string,
  price: string,
): string | null {
  if (
    !projectMarketplaceRequestQuantitySchema.safeParse(quantity).success ||
    !projectMarketplaceRequestPriceSchema.safeParse(price).success
  )
    return null;
  const cents =
    (BigInt(quantity.replace('.', '')) * BigInt(price.replace('.', '')) +
      500n) /
    1000n;
  if (cents <= 0n || cents > 10000000000000000n) return null;
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}
export function compatibleProjectMarketplaceRequestOffer(
  target: ProjectMarketplaceRequestTarget,
  offer: ProjectMarketplaceRequestOffer,
): boolean {
  if (
    !projectMarketplaceRequestTargetSchema.safeParse(target).success ||
    !projectMarketplaceRequestOfferSchema.safeParse(offer).success
  )
    return false;
  return (
    target.unit === normalizeProjectMarketplaceRequestUnit(offer.unit) &&
    BigInt(target.quantity.replace('.', '')) >=
      BigInt(offer.minQuantity.replace('.', '')) &&
    projectMarketplaceRequestTotal(target.quantity, offer.price) !== null
  );
}
export const projectMarketplaceRequestCommandSchema = z
  .object({
    operation: z.literal('marketplace_request'),
    projectId: z.uuid(),
    target: projectMarketplaceRequestTargetSchema,
    values: z.object({ offer: projectMarketplaceRequestOfferSchema }).strict(),
  })
  .strict()
  .refine(({ target, values }) =>
    compatibleProjectMarketplaceRequestOffer(target, values.offer),
  );

export const projectMarketplaceRequestDatabaseReceiptSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    material_id: z.uuid(),
    order_id: z.uuid(),
    submission_id: z.uuid(),
    target: projectMarketplaceRequestTargetSchema,
    offer: projectMarketplaceRequestOfferSchema,
    total: projectMarketplaceRequestTotalSchema,
    status: z.literal('requested'),
  })
  .strict();
