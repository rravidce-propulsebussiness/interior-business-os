import { describe, expect, it } from 'vitest';
import {
  compatibleProjectMarketplaceRequestOffer,
  normalizeProjectMarketplaceRequestUnit,
  projectMarketplaceRequestCommandSchema,
  projectMarketplaceRequestFormSchema,
  projectMarketplaceRequestOfferSchema,
  projectMarketplaceRequestPriceSchema,
  projectMarketplaceRequestQuantitySchema,
  projectMarketplaceRequestTargetSchema,
  projectMarketplaceRequestTotal,
} from '../app/dashboard/projects/project-marketplace-request-schema';
import {
  marketplaceCommand,
  marketplaceOffer,
  marketplaceTarget,
} from './mobile-project-marketplace-fixtures';

describe('exact retained marketplace request input', () => {
  it('accepts canonical decimal strings and the complete immutable snapshots', () => {
    expect(projectMarketplaceRequestQuantitySchema.parse('1.000')).toBe(
      '1.000',
    );
    expect(projectMarketplaceRequestPriceSchema.parse('1.00')).toBe('1.00');
    expect(
      projectMarketplaceRequestCommandSchema.parse(marketplaceCommand()),
    ).toEqual(marketplaceCommand());
    expect(projectMarketplaceRequestFormSchema.parse({ offer: null })).toEqual({
      offer: null,
    });
  });
  it.each([
    '1x000',
    '01.000',
    '1',
    '1.0',
    '1.0000',
    '1e3',
    ' 1.000',
    '+1.000',
    '-1.000',
    '0.000',
    '1000000.001',
    'NaN',
  ])('rejects quantity coercion %s', (value) => {
    expect(
      projectMarketplaceRequestQuantitySchema.safeParse(value).success,
    ).toBe(false);
  });
  it.each([
    '1x00',
    '01.00',
    '1',
    '1.0',
    '1.000',
    '1e3',
    '0.00',
    '100000000000.01',
  ])('rejects price coercion %s', (value) => {
    expect(projectMarketplaceRequestPriceSchema.safeParse(value).success).toBe(
      false,
    );
  });
  it('calculates PostgreSQL positive numeric rounding without floating point loss', () => {
    expect(projectMarketplaceRequestTotal('12.345', '299.95')).toBe('3702.88');
    expect(projectMarketplaceRequestTotal('0.005', '1.00')).toBe('0.01');
    expect(projectMarketplaceRequestTotal('0.004', '1.00')).toBe(null);
    expect(projectMarketplaceRequestTotal('1000.000', '100000000000.00')).toBe(
      '100000000000000.00',
    );
    expect(projectMarketplaceRequestTotal('1000.001', '100000000000.00')).toBe(
      null,
    );
  });
  it.each([
    ['Bag', 'bags'],
    [' pieces ', 'nos'],
    ['square meters', 'sqm'],
    ['metre', 'metres'],
    ['ton', 'tonnes'],
    ['liter', 'litres'],
    ['yard', 'yards'],
    ['foot', 'feet'],
  ])('matches canonical unit alias %s', (raw, unit) => {
    expect(normalizeProjectMarketplaceRequestUnit(raw!)).toBe(unit);
  });
  it('does not invent unit conversions or strip whitespace that PostgreSQL retains', () => {
    expect(
      compatibleProjectMarketplaceRequestOffer(marketplaceTarget, {
        ...marketplaceOffer,
        unit: 'kg',
      }),
    ).toBe(false);
    expect(
      compatibleProjectMarketplaceRequestOffer(marketplaceTarget, {
        ...marketplaceOffer,
        unit: '\tbag',
      }),
    ).toBe(false);
    expect(
      compatibleProjectMarketplaceRequestOffer(marketplaceTarget, {
        ...marketplaceOffer,
        unit: '\u00a0bag',
      }),
    ).toBe(false);
    expect(
      compatibleProjectMarketplaceRequestOffer(marketplaceTarget, {
        ...marketplaceOffer,
        minQuantity: '12.346',
      }),
    ).toBe(false);
  });
  it.each([
    { item: '\0cement' },
    { item: '\ud800cement' },
    { item: 'x' },
    { quantity: 12.345 },
    { version: -1 },
    { version: 2147483647 },
    { version: '3' },
    { version: 1.5 },
    { context: marketplaceTarget.context.toUpperCase() },
    { unit: 'bag' },
    { paid: true },
  ])('rejects a malformed material snapshot %#', (patch) => {
    expect(
      projectMarketplaceRequestTargetSchema.safeParse({
        ...marketplaceTarget,
        ...patch,
      }).success,
    ).toBe(false);
  });
  it.each([
    { sellerName: '\udfffshop' },
    { name: 'x'.repeat(161) },
    { sku: '' },
    { unit: '' },
    { currency: 'inr' },
    { minQuantity: '0.000' },
    { minQuantity: '100000000000.000' },
    { price: 299.95 },
    { version: 2147483647 },
    { accepted: true },
  ])('rejects a malformed supplier snapshot %#', (patch) => {
    expect(
      projectMarketplaceRequestOfferSchema.safeParse({
        ...marketplaceOffer,
        ...patch,
      }).success,
    ).toBe(false);
  });
  it('preserves exact valid unicode names and rejects extra commands or empty selection', () => {
    const item = '🧱'.repeat(200);
    expect(
      projectMarketplaceRequestTargetSchema.parse({
        ...marketplaceTarget,
        item,
      }).item,
    ).toBe(item);
    for (const command of [
      { ...marketplaceCommand(), accepted: true },
      { ...marketplaceCommand(), operation: 'supplier_accept' },
      { ...marketplaceCommand(), values: { offer: null } },
    ])
      expect(
        projectMarketplaceRequestCommandSchema.safeParse(command).success,
      ).toBe(false);
  });
});
