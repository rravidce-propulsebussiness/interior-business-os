import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
  requirePermission: vi.fn(),
  activeOrganization: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mocks.activeOrganization,
  serverServices: async () => ({
    authorization: {
      requireAuthenticatedUser: mocks.requireAuthenticatedUser,
      requirePermission: mocks.requirePermission,
    },
    client: { rpc: mocks.rpc },
  }),
}));

import { GET } from './route';

const userId = '11111111-1111-4111-8111-111111111111';
const orgId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const scope = userId + ':' + orgId;
const recordId = '22222222-2222-4222-8222-222222222222';
const generation = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  mocks.requireAuthenticatedUser.mockReset().mockResolvedValue({ id: userId });
  mocks.requirePermission.mockReset().mockResolvedValue(undefined);
  mocks.activeOrganization
    .mockReset()
    .mockResolvedValue({ organizationId: orgId });
  mocks.rpc.mockReset();
});

describe('/api/mobile/changes', () => {
  it('returns validated incremental deltas scoped to the authenticated workspace', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        complete: true,
        domain: 'lead',
        generation,
        headRevision: '42',
        floorRevision: '0',
        hasMore: false,
        changes: [{ recordId, revision: '42', action: 'upsert' }],
      },
      error: null,
    });
    const res = await GET(
      new Request(
        `https://sghomesinterior.in/api/mobile/changes?domain=lead&after=41&generation=${generation}&limit=50`,
        { headers: { 'x-workspace-scope': scope } },
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.requirePermission).toHaveBeenCalledWith(orgId, 'lead.view');
    expect(mocks.rpc).toHaveBeenCalledWith('mobile_domain_feed_since', {
      p_org: orgId,
      p_domain: 'lead',
      p_after_revision: 41,
      p_generation: generation,
      p_limit: 50,
    });
    expect(await res.json()).toEqual({
      mobileScope: scope,
      complete: true,
      domain: 'lead',
      generation,
      headRevision: '42',
      floorRevision: '0',
      hasMore: false,
      changes: [{ recordId, revision: '42', action: 'upsert' }],
    });
  });

  it('rejects mismatched workspace scope, unsupported domains and missing scope', async () => {
    const missing = await GET(
      new Request('https://sghomesinterior.in/api/mobile/changes?domain=lead'),
    );
    expect(missing.status).toBe(400);

    const wrongScope = await GET(
      new Request('https://sghomesinterior.in/api/mobile/changes?domain=lead', {
        headers: {
          'x-workspace-scope': '99999999-9999-4999-8999-999999999999:' + orgId,
        },
      }),
    );
    expect(wrongScope.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();

    const badDomain = await GET(
      new Request(
        'https://sghomesinterior.in/api/mobile/changes?domain=unknown',
        { headers: { 'x-workspace-scope': scope } },
      ),
    );
    expect(badDomain.status).toBe(400);
  });

  it('checks domain-specific view permissions for quotation, customer, project, invoice and payment feeds', async () => {
    for (const [domain, permission] of [
      ['quotation', 'quotation.view'],
      ['customer', 'customer.view'],
      ['project', 'project.view'],
      ['invoice', 'invoice.view'],
      ['payment', 'payment.view'],
    ] as const) {
      mocks.rpc.mockResolvedValueOnce({
        data: {
          complete: true,
          domain,
          generation,
          headRevision: '0',
          floorRevision: '0',
          hasMore: false,
          changes: [],
        },
        error: null,
      });
      const res = await GET(
        new Request(
          `https://sghomesinterior.in/api/mobile/changes?domain=${domain}`,
          { headers: { 'x-workspace-scope': scope } },
        ),
      );
      expect(res.status).toBe(200);
      expect(mocks.requirePermission).toHaveBeenCalledWith(orgId, permission);
    }
  });
});
