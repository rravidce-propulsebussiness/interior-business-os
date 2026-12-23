import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceData, StageMarketplaceProduct } from './project-v2-data';
import { ProjectMaterialMarketplaceEntry } from './project-material-marketplace-entry';
import {
  compatibleMarketplaceOffers,
  projectMaterialMarketplaceContext,
} from './project-material-marketplace-policy';
import { requestMaterialFromMarketplace } from './[id]/site/stage-checklist-actions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./[id]/site/stage-checklist-actions', () => ({
  requestMaterialFromMarketplace: vi.fn(),
}));

const offer = (
  id: string,
  unit: string,
  minQuantity = 10,
): StageMarketplaceProduct => ({
  id,
  name: 'Published cement',
  unit,
  minQuantity,
  price: 350,
  currency: 'INR',
  seller: 'Supplier',
  sku: id,
});
const workspace = () =>
  ({
    project: { id: 'project' },
    permissions: { purchaseManage: true },
    materialAccess: { canOrder: true },
    marketplaceOffers: [
      offer('compatible', 'Bag'),
      offer('wrong-unit', 'tonne'),
      offer('too-large', 'bags', 100),
    ],
    site: {
      stage: 'execution',
      materials: [
        {
          id: 'material',
          project_id: 'project',
          item: 'Cement',
          quantity: '20',
          unit: 'bags',
          status: 'approved',
          source: '',
          vendor_reference: '',
          marketplace_status: '',
        },
      ],
    },
  }) as unknown as WorkspaceData;
const render = (data: WorkspaceData, materialId = 'material') =>
  renderToStaticMarkup(
    createElement(ProjectMaterialMarketplaceEntry, { data, materialId }),
  );

describe('Approved project material marketplace entry', () => {
  it('is mounted in Procurement and uses the original material ID with compatible published listings', () => {
    const source = readFileSync(
      new URL('./project-workspace-view.tsx', import.meta.url),
      'utf8',
    );
    expect(source).toContain(
      '<ProjectMaterialMarketplaceEntry data={d} materialId={m.id} />',
    );
    const data = workspace();
    const before = structuredClone(data);
    const html = render(data);
    expect(html).toContain('Find supplier in marketplace');
    expect(html).toContain('name="materialId"');
    expect(html).toContain('value="material"');
    expect(html).toContain('value="compatible"');
    expect(html).not.toContain('value="wrong-unit"');
    expect(html).not.toContain('value="too-large"');
    expect(html).toContain('Send order request to seller');
    expect(requestMaterialFromMarketplace).not.toHaveBeenCalled();
    expect(data).toEqual(before);
  });

  it('requires live execution, project-specific ordering access and purchase management independently', () => {
    for (const phase of ['design', 'client_approved', 'handover']) {
      const data = workspace();
      data.site!.stage = phase;
      expect(render(data)).toBe('');
    }
    const noOrder = workspace();
    noOrder.materialAccess.canOrder = false;
    expect(render(noOrder)).toBe('');
    const noPurchases = workspace();
    noPurchases.permissions.purchaseManage = false;
    expect(render(noPurchases)).toBe('');
  });

  it('requires an approved canonical material in this exact project', () => {
    for (const status of ['requested', 'rejected', 'cancelled']) {
      const data = workspace();
      data.site!.materials[0]!.status = status;
      expect(render(data)).toBe('');
    }
    expect(
      projectMaterialMarketplaceContext(workspace(), 'unknown'),
    ).toBeNull();
    const otherProject = workspace();
    otherProject.site!.materials[0]!.project_id = 'other-project';
    expect(render(otherProject)).toBe('');
  });

  it('shows an active seller request without offering a duplicate or claiming delivery', () => {
    const data = workspace();
    Object.assign(data.site!.materials[0]!, {
      source: 'marketplace',
      marketplace_status: 'requested',
      vendor_reference: 'Marketplace request order-id',
    });
    const html = render(data);
    expect(html).toContain('Awaiting supplier acceptance');
    expect(html).toContain('delivery is not');
    expect(html).not.toContain('<form');
    data.site!.materials[0]!.marketplace_status = '';
    expect(render(data)).toContain('Awaiting supplier acceptance');
  });

  it('permits another supplier only after rejection while the material approval remains valid', () => {
    const data = workspace();
    Object.assign(data.site!.materials[0]!, {
      source: 'marketplace',
      marketplace_status: 'rejected',
      vendor_reference: 'Marketplace request rejected order-id',
    });
    expect(render(data)).toContain('previous supplier request was declined');
    expect(render(data)).toContain('Send order request to seller');
    data.site!.materials[0]!.marketplace_status = '';
    expect(render(data)).toContain('Send order request to seller');
    data.site!.materials[0]!.status = 'rejected';
    expect(render(data)).toBe('');
  });

  it('keeps supplier acceptance distinct from site delivery even when one saved status lags', () => {
    const data = workspace();
    Object.assign(data.site!.materials[0]!, {
      source: 'marketplace',
      marketplace_status: 'accepted',
    });
    expect(render(data)).toContain(
      'Supplier confirmed. Record delivery separately',
    );
    expect(render(data)).not.toContain('<form');
    data.site!.materials[0]!.status = 'ordered';
    expect(render(data)).toContain(
      'Supplier confirmed. Record delivery separately',
    );
    data.site!.materials[0]!.status = 'received';
    expect(render(data)).toContain('Delivery marked received.');
    expect(render(data)).not.toContain('<form');
  });

  it('does not offer marketplace ordering for an existing outside order', () => {
    const data = workspace();
    Object.assign(data.site!.materials[0]!, {
      source: 'outside',
      status: 'ordered',
    });
    expect(render(data)).toBe('');
  });
});

describe('Marketplace unit and quantity compatibility', () => {
  it('normalizes synonyms on both sides without inventing conversions', () => {
    expect(
      compatibleMarketplaceOffers({ quantity: 20, unit: ' BAG ' }, [
        offer('bags', 'bags'),
        offer('tonnes', 'tonnes'),
      ]).map((row) => row.id),
    ).toEqual(['bags']);
    expect(
      compatibleMarketplaceOffers({ quantity: 20, unit: 'sqm' }, [
        offer('sqm', 'square metres'),
        offer('sqft', 'square feet'),
      ]).map((row) => row.id),
    ).toEqual(['sqm']);
    expect(
      compatibleMarketplaceOffers({ quantity: 20, unit: 'tonnes' }, [
        offer('tonnes', 'mt'),
        offer('kg', 'kg'),
      ]).map((row) => row.id),
    ).toEqual(['tonnes']);
  });

  it('enforces published minimum quantities and the canonical marketplace maximum', () => {
    const offers = [offer('match', 'bags', 20)];
    expect(
      compatibleMarketplaceOffers({ quantity: 19.99, unit: 'bags' }, offers),
    ).toEqual([]);
    expect(
      compatibleMarketplaceOffers({ quantity: 20, unit: 'bags' }, offers),
    ).toEqual(offers);
    expect(
      compatibleMarketplaceOffers({ quantity: 1000000, unit: 'bags' }, offers),
    ).toEqual(offers);
    for (const quantity of [
      0,
      -1,
      1000001,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ])
      expect(
        compatibleMarketplaceOffers({ quantity, unit: 'bags' }, offers),
      ).toEqual([]);
    expect(
      compatibleMarketplaceOffers({ quantity: 20, unit: '' }, [
        offer('empty', ''),
      ]),
    ).toEqual([]);
    expect(
      compatibleMarketplaceOffers({ quantity: 20, unit: 'bags' }, [
        offer('bad', 'bags', Number.NaN),
      ]),
    ).toEqual([]);
  });

  it('explains unavailable compatible listings without sending an order', () => {
    const data = workspace();
    data.marketplaceOffers = [offer('wrong-unit', 'tonnes')];
    const html = render(data);
    expect(html).toContain('No compatible published marketplace product');
    expect(html).not.toContain('<form');
    expect(requestMaterialFromMarketplace).not.toHaveBeenCalled();
  });
});
