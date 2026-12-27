import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  coherentProjectMarketplaceRequestOffers,
  coherentProjectMarketplaceRequestSources,
  loadProjectMarketplaceRequestContext,
  parseProjectMarketplaceRequestContext,
} from '../app/dashboard/projects/project-marketplace-request-data';
import {
  marketplaceOffer,
  marketplaceOrg,
  marketplaceOther,
  marketplaceProject,
  marketplaceTarget,
} from './mobile-project-marketplace-fixtures';

const data = (patch: Record<string, unknown> = {}) => ({
  organization_id: marketplaceOrg,
  project_id: marketplaceProject,
  complete: true,
  can_submit: true,
  sources: [{ ...marketplaceTarget }],
  offers: [{ ...marketplaceOffer }],
  reason: null,
  ...patch,
});
const parse = (value: unknown) =>
  parseProjectMarketplaceRequestContext(
    value,
    marketplaceOrg,
    marketplaceProject,
  );
const material = () => ({
  id: marketplaceTarget.materialId,
  item: marketplaceTarget.item,
  quantity: 12.345,
  unit: 'bags',
  status: 'approved',
  source: 'undecided',
});
const offer = () => ({
  id: marketplaceOffer.productId,
  name: marketplaceOffer.name,
  sku: marketplaceOffer.sku,
  unit: marketplaceOffer.unit,
  price: 299.95,
  minQuantity: 2,
  currency: 'INR',
  seller: marketplaceOffer.sellerName,
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ data: data(), error: null });
});
describe('current canonical material and offer projection', () => {
  it('uses only the stable context RPC and matches independently loaded rich records', async () => {
    const context = await loadProjectMarketplaceRequestContext(
      marketplaceOrg,
      marketplaceProject,
    );
    expect(context).toEqual({
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [marketplaceTarget],
      offers: [marketplaceOffer],
      reason: null,
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_marketplace_request_context',
      { p_org: marketplaceOrg, p_project: marketplaceProject },
    );
    expect(
      coherentProjectMarketplaceRequestSources(
        marketplaceProject,
        [material()],
        context,
      ),
    ).toEqual([marketplaceTarget]);
    expect(coherentProjectMarketplaceRequestOffers([offer()], context)).toEqual(
      [marketplaceOffer],
    );
  });
  it.each([
    { organization_id: marketplaceOther },
    { project_id: marketplaceOther },
    { accepted: true },
    { complete: false },
    { can_submit: false },
    { reason: '' },
    { sources: [marketplaceTarget, marketplaceTarget] },
    { offers: [marketplaceOffer, marketplaceOffer] },
    { sources: Array.from({ length: 251 }, () => marketplaceTarget) },
    { offers: Array.from({ length: 101 }, () => marketplaceOffer) },
    { offers: [{ ...marketplaceOffer, sellerOrganizationId: marketplaceOrg }] },
    {
      offers: [
        marketplaceOffer,
        { ...marketplaceOffer, productId: marketplaceOther, currency: 'USD' },
      ],
    },
  ])(
    'rejects partial, duplicate, foreign or over-limit authority %#',
    (patch) => {
      expect(() => parse(data(patch))).toThrow();
    },
  );
  it('returns a reason and no authority when complete inventory cannot be confirmed', () => {
    expect(
      parse(
        data({
          complete: false,
          can_submit: false,
          sources: [],
          offers: [],
          reason: 'Refresh material sources',
        }),
      ),
    ).toEqual({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
      offers: [],
      reason: 'Refresh material sources',
    });
  });
  it('allows current project read rights with no supplier ordering grant', () => {
    expect(
      parse(data({ can_submit: false, sources: [], offers: [] })).access.submit,
    ).toBe(false);
  });
  it.each([
    { status: 'requested' },
    { status: 'ordered' },
    { status: 'received' },
    { quantity: 12.346 },
    { quantity: 12.3451 },
    { unit: 'kg' },
    { item: 'New material' },
    { project_id: marketplaceOther },
    { marketplace_status: 'requested' },
    { marketplace_status: 'accepted' },
    { source: 'marketplace', vendor_reference: 'Marketplace request original' },
  ])(
    'denies a grant inconsistent with the displayed canonical material %#',
    (patch) => {
      expect(() =>
        coherentProjectMarketplaceRequestSources(
          marketplaceProject,
          [{ ...material(), ...patch }],
          parse(data()),
        ),
      ).toThrow();
    },
  );
  it('permits a fresh approved material after a real supplier rejection without losing history identity', () => {
    const row = {
      ...material(),
      source: 'marketplace',
      marketplace_status: 'rejected',
      vendor_reference: 'Marketplace request rejected original',
    };
    expect(
      coherentProjectMarketplaceRequestSources(
        marketplaceProject,
        [row],
        parse(data()),
      ),
    ).toEqual([marketplaceTarget]);
  });
  it('rejects hidden source and duplicate material records while allowing ineligible visible rows', () => {
    expect(() =>
      coherentProjectMarketplaceRequestSources(
        marketplaceProject,
        [],
        parse(data()),
      ),
    ).toThrow();
    expect(() =>
      coherentProjectMarketplaceRequestSources(
        marketplaceProject,
        [material(), material()],
        parse(data()),
      ),
    ).toThrow();
    expect(
      coherentProjectMarketplaceRequestSources(
        marketplaceProject,
        [
          material(),
          { ...material(), id: marketplaceOther, status: 'requested' },
        ],
        parse(data()),
      ),
    ).toEqual([marketplaceTarget]);
  });
  it.each([
    { name: 'Other' },
    { sku: 'other' },
    { unit: 'bag' },
    { price: 299.96 },
    { minQuantity: 3 },
    { currency: 'USD' },
    { seller: 'Another seller' },
  ])('rejects a changed rich offer snapshot %#', (patch) => {
    expect(() =>
      coherentProjectMarketplaceRequestOffers(
        [{ ...offer(), ...patch }],
        parse(data()),
      ),
    ).toThrow();
  });
  it('fails closed on a denied source refresh without seeding or sending', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(
      await loadProjectMarketplaceRequestContext(
        marketplaceOrg,
        marketplaceProject,
      ),
    ).toMatchObject({
      access: { complete: false, submit: false },
      sources: [],
      offers: [],
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
