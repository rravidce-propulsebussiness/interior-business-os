import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  services: vi.fn(),
  authenticate: vi.fn(),
  permission: vi.fn(),
  context: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
  verifyQcEvidence: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  activeOrganization: mock.context,
}));
vi.mock('../app/dashboard/projects/[id]/site/actions', () => ({
  uploadProjectSiteMedia: vi.fn(),
}));
// Supplier requests must not access inspection-photo verification or its service client.
vi.mock('../app/dashboard/projects/[id]/site/qc-evidence', () => ({
  verifyProjectStageQcEvidence: mock.verifyQcEvidence,
}));
import { deliverProjectMarketplace } from '../app/api/mobile/editor/project-marketplace';
import {
  lookupProjectMarketplaceRequest,
  requestMaterialFromMarketplace,
  submitProjectMarketplaceRequest,
} from '../app/dashboard/projects/[id]/site/stage-checklist-actions';
import {
  marketplaceCommand,
  marketplaceDatabaseReceipt,
  marketplaceOffer,
  marketplaceOrg,
  marketplaceOther,
  marketplaceProject,
  marketplaceSubmission,
  marketplaceTarget,
} from './mobile-project-marketplace-fixtures';

beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: {
      requireAuthenticatedUser: mock.authenticate,
      requirePermission: mock.permission,
    },
  });
  mock.authenticate.mockResolvedValue({ id: marketplaceOther });
  mock.context.mockResolvedValue({ organizationId: marketplaceOrg });
  mock.rpc.mockResolvedValue({
    data: marketplaceDatabaseReceipt(),
    error: null,
  });
});
afterEach(() => {
  expect(mock.verifyQcEvidence).not.toHaveBeenCalled();
});

describe('durable supplier request delivery and read-only recovery', () => {
  it('rejects unauthenticated delivery and receipt recovery before writing', async () => {
    mock.authenticate.mockRejectedValue(new Error('Authentication required'));
    for (const lookup of [false, true]) {
      expect(
        await deliverProjectMarketplace(
          marketplaceCommand(),
          marketplaceSubmission,
          lookup,
        ),
      ).toMatchObject({ ok: false });
    }
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it('sends the exact original snapshots and submission to the single fixed writer', async () => {
    const result = await deliverProjectMarketplace(
      marketplaceCommand(),
      marketplaceSubmission,
    );
    expect(result).toEqual({
      ok: true,
      operation: 'marketplace_request',
      projectId: marketplaceProject,
      materialId: marketplaceTarget.materialId,
      orderId: marketplaceOther,
      submissionId: marketplaceSubmission,
      target: marketplaceTarget,
      offer: marketplaceOffer,
      total: '3702.88',
      status: 'requested',
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_marketplace_request_commit',
      {
        p_org: marketplaceOrg,
        p_project: marketplaceProject,
        p_target: marketplaceTarget,
        p_offer: marketplaceOffer,
        p_submission: marketplaceSubmission,
      },
    );
  });
  it('looks up only the original receipt, preserving requested acknowledgment after later seller decisions', async () => {
    expect(
      await deliverProjectMarketplace(
        marketplaceCommand(),
        marketplaceSubmission,
        true,
      ),
    ).toMatchObject({ ok: true, status: 'requested' });
    expect(mock.rpc.mock.calls.map(([name]) => name)).toEqual([
      'project_marketplace_request_receipt_read',
    ]);
    expect(mock.permission).not.toHaveBeenCalled();
  });
  it.each([null, {}, { ok: true }, { saved: true }])(
    'holds an unknown/empty acknowledgment without retrying %#',
    async (data) => {
      mock.rpc.mockResolvedValue({ data, error: null });
      expect(
        await lookupProjectMarketplaceRequest(
          marketplaceCommand(),
          marketplaceSubmission,
        ),
      ).toMatchObject({ ok: false });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.rpc.mock.calls[0]?.[0]).toBe(
        'project_marketplace_request_receipt_read',
      );
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );
  it.each([
    { organization_id: marketplaceOther },
    { project_id: marketplaceOther },
    { material_id: marketplaceOther },
    { submission_id: marketplaceOther },
    { order_id: 'missing' },
    { status: 'accepted' },
    { status: 'rejected' },
    { target: { ...marketplaceTarget, version: 4 } },
    { target: { ...marketplaceTarget, quantity: '12.346' } },
    { offer: { ...marketplaceOffer, price: '299.96' } },
    { offer: { ...marketplaceOffer, sellerName: 'Other supplier' } },
    { offer: { ...marketplaceOffer, context: marketplaceTarget.context } },
    { total: '3702.87' },
    { total: 3702.88 },
    { payment: 'paid' },
  ])(
    'rejects a foreign, stale or fabricated acknowledgment %#',
    async (patch) => {
      mock.rpc.mockResolvedValue({
        data: { ...marketplaceDatabaseReceipt(), ...patch },
        error: null,
      });
      expect(
        await submitProjectMarketplaceRequest(
          marketplaceCommand(),
          marketplaceSubmission,
        ),
      ).toMatchObject({ ok: false });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );
  it('retains the accepted receipt even when a view refresh fails', async () => {
    mock.revalidate.mockImplementation(() => {
      throw new Error('Cache unavailable');
    });
    expect(
      await deliverProjectMarketplace(
        marketplaceCommand(),
        marketplaceSubmission,
      ),
    ).toMatchObject({ ok: true, orderId: marketplaceOther });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('holds an uncertain network response without any automatic send or lookup replay', async () => {
    mock.rpc.mockRejectedValue(new Error('Connection lost after dispatch'));
    expect(
      await deliverProjectMarketplace(
        marketplaceCommand(),
        marketplaceSubmission,
      ),
    ).toMatchObject({ ok: false });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('validates both delivery and exported server actions before obtaining authority', async () => {
    const invalid = {
      ...marketplaceCommand(),
      values: { offer: { ...marketplaceOffer, price: '1x00' } },
    };
    expect(
      await deliverProjectMarketplace(invalid, marketplaceSubmission),
    ).toMatchObject({ ok: false });
    expect(
      await submitProjectMarketplaceRequest(invalid, marketplaceSubmission),
    ).toMatchObject({ ok: false });
    expect(
      await lookupProjectMarketplaceRequest(invalid, marketplaceSubmission),
    ).toMatchObject({ ok: false });
    expect(
      await deliverProjectMarketplace(marketplaceCommand(), 'bad'),
    ).toMatchObject({ ok: false });
    expect(
      await deliverProjectMarketplace(
        marketplaceCommand(),
        marketplaceSubmission,
        'true' as never,
      ),
    ).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
  });
  it('keeps the website canonical UUID acknowledgment accepted across cache failure', async () => {
    mock.rpc.mockResolvedValue({ data: marketplaceOther, error: null });
    mock.revalidate.mockImplementation(() => {
      throw new Error('Cache unavailable');
    });
    const form = new FormData();
    form.set('materialId', marketplaceTarget.materialId);
    form.set('productId', marketplaceOffer.productId);
    expect(
      await requestMaterialFromMarketplace(marketplaceProject, form),
    ).toMatchObject({ saved: true });
    expect(mock.rpc.mock.calls[0]?.[0]).toBe('project_site_marketplace_order');
    expect(mock.permission).toHaveBeenCalledExactlyOnceWith(
      marketplaceOrg,
      'purchase.manage',
    );
  });
  it.each([null, {}, true, { saved: true }])(
    'rejects an empty website success %#',
    async (data) => {
      mock.rpc.mockResolvedValue({ data, error: null });
      const form = new FormData();
      form.set('materialId', marketplaceTarget.materialId);
      form.set('productId', marketplaceOffer.productId);
      expect(
        await requestMaterialFromMarketplace(marketplaceProject, form),
      ).toMatchObject({ saved: false });
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );
});
