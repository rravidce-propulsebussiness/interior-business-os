import { describe, expect, it } from 'vitest';
import {
  canEditProjectMarketplaceRequest,
  canSubmitProjectMarketplaceRequest,
  currentProjectMarketplaceRequestOffers,
  projectMarketplaceRequestIndex,
  sameProjectMarketplaceRequestOffer,
  sameProjectMarketplaceRequestTarget,
  selectProjectMarketplaceRequest,
} from './project-marketplace-request-model';
import {
  doneView,
  nativeView,
  offer,
  offerB,
  other,
  projectId,
  provider,
  target,
} from './project-marketplace-request.test-fixtures';

const select = () =>
  selectProjectMarketplaceRequest(
    projectMarketplaceRequestIndex(provider()),
    projectId,
    target.materialId,
  )!;
describe('current supplier quote authority and exact snapshot selection', () => {
  it('requires the complete typed inventory and correct project before exposing a write selection', () => {
    const input = provider();
    const before = structuredClone(input);
    const index = projectMarketplaceRequestIndex(input);
    expect(
      selectProjectMarketplaceRequest(index, projectId, target.materialId)
        ?.offers,
    ).toEqual([offer, offerB]);
    expect(
      selectProjectMarketplaceRequest(index, other, target.materialId),
    ).toBeNull();
    expect(selectProjectMarketplaceRequest(index, projectId, other)).toBeNull();
    expect(input).toEqual(before);
    expect(
      projectMarketplaceRequestIndex({ projectId, organizationId: other })
        .access,
    ).toBeNull();
  });

  it.each([
    { access: { schemaVersion: 1, complete: false, submit: true } },
    { access: { schemaVersion: 2, complete: true, submit: true } },
    { access: { schemaVersion: 1, complete: true, submit: false } },
    { sources: [target, target] },
    { offers: [offer, offer] },
    { offers: [offer, { ...offerB, currency: 'USD' }] },
    { sources: [{ ...target, quantity: '12.3450' }] },
    { offers: [{ ...offer, price: '2.9995e2' }] },
    { offers: [{ ...offer, sellerOrganizationId: provider().organizationId }] },
    { reason: 'The complete catalogue is unavailable.' },
  ])('fails closed for inconsistent catalogue or authority %#', (patch) => {
    const index = projectMarketplaceRequestIndex({
      ...provider(),
      ...patch,
    } as Parameters<typeof projectMarketplaceRequestIndex>[0]);
    expect(index.access).toBeNull();
    expect(
      selectProjectMarketplaceRequest(index, projectId, target.materialId),
    ).toBeNull();
    expect(index.message).not.toBe('');
  });

  it('retains read-only project identity after write permission or all eligible sources disappear', () => {
    const input = provider();
    input.access.submit = false;
    input.sources = [];
    input.offers = [];
    const index = projectMarketplaceRequestIndex(input);
    expect(index.access).toEqual(input.access);
    expect(
      selectProjectMarketplaceRequest(index, projectId, target.materialId),
    ).toBeNull();
    expect(canEditProjectMarketplaceRequest(doneView(), null)).toBe(false);
  });

  it('filters incompatible unit and minimum quantity without converting raw quote bytes', () => {
    const input = provider();
    input.offers = [offer, { ...offerB, unit: 'tonnes' }];
    expect(
      selectProjectMarketplaceRequest(
        projectMarketplaceRequestIndex(input),
        projectId,
        target.materialId,
      )?.offers,
    ).toEqual([offer]);
    input.offers = [offer, { ...offerB, minQuantity: '12.346' }];
    expect(
      selectProjectMarketplaceRequest(
        projectMarketplaceRequestIndex(input),
        projectId,
        target.materialId,
      )?.offers,
    ).toEqual([offer]);
    expect(offer.unit).toBe(' Bag ');
  });

  it.each([
    'productId',
    'name',
    'sku',
    'unit',
    'price',
    'minQuantity',
    'currency',
    'sellerId',
    'sellerOrganizationId',
    'sellerName',
    'context',
    'version',
  ] as const)('does not treat changed %s as the original quote', (field) => {
    const changed = {
      ...offer,
      [field]:
        field === 'version'
          ? offer.version + 1
          : String(offer[field]) + 'changed',
    };
    expect(sameProjectMarketplaceRequestOffer(offer, changed)).toBe(false);
  });

  it.each([
    'materialId',
    'item',
    'quantity',
    'unit',
    'context',
    'version',
  ] as const)(
    'does not treat changed material %s as the reviewed target',
    (field) => {
      const changed = {
        ...target,
        [field]:
          field === 'version'
            ? target.version + 1
            : String(target[field]) + 'changed',
      };
      expect(sameProjectMarketplaceRequestTarget(target, changed)).toBe(false);
    },
  );

  it('requires exact native and current provider membership plus acknowledged raw selection', () => {
    const view = nativeView();
    const selection = select();
    expect(canSubmitProjectMarketplaceRequest(view, selection, { offer })).toBe(
      true,
    );
    expect(
      canSubmitProjectMarketplaceRequest(view, selection, { offer: offerB }),
    ).toBe(false);
    view.offers = [{ ...offer, price: '500.00' }, offerB];
    expect(currentProjectMarketplaceRequestOffers(view, selection)).toEqual([
      offerB,
    ]);
    expect(canSubmitProjectMarketplaceRequest(view, selection, { offer })).toBe(
      false,
    );
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'never edits a %s request even with misleading write flags',
    (status) => {
      const view = { ...nativeView(), status };
      expect(canEditProjectMarketplaceRequest(view, select())).toBe(false);
      expect(
        canSubmitProjectMarketplaceRequest(view, select(), { offer }),
      ).toBe(false);
    },
  );

  it('holds quote/authority changes instead of adopting the newer price or seller', () => {
    const previous = select();
    const input = provider();
    input.offers[0] = { ...offer, price: '400.00', version: offer.version + 1 };
    const current = selectProjectMarketplaceRequest(
      projectMarketplaceRequestIndex(input),
      projectId,
      target.materialId,
    )!;
    expect(previous.scope).not.toBe(current.scope);
    expect(
      canSubmitProjectMarketplaceRequest(nativeView(), current, { offer }),
    ).toBe(false);
    expect(nativeView().values?.offer).toEqual(offer);
  });
});
