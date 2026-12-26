import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  from: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createVerifiedBearerDatabase: state.verify,
}));
vi.mock('@business-os/database/repository', () => ({
  createRepository: () => ({
    user: vi.fn(),
    context: state.context,
    platformContext: vi.fn(),
    hasEntitlement: vi.fn(),
  }),
}));
import { GET } from './route';

const userId = '11111111-1111-4111-8111-111111111111';
const orgId = '22222222-2222-4222-8222-222222222222';
const membershipId = '33333333-3333-4333-8333-333333333333';
const otherId = '44444444-4444-4444-8444-444444444444';
const origin = 'https://staging.example.invalid';
const membership = {
  id: membershipId,
  organization_id: orgId,
  user_id: userId,
  status: 'active',
};
const company = {
  id: orgId,
  name: 'Fixture',
  slug: 'fixture',
  status: 'active',
};

function result(data: unknown) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    gt: vi.fn(),
    in: vi.fn(),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data, error: null }).then(resolve),
  };
  for (const method of ['select', 'eq', 'order', 'limit', 'gt', 'in'] as const)
    query[method].mockReturnValue(query);
  return query;
}
function request(query = '') {
  return new Request(origin + '/api/universal/session' + query, {
    headers: { authorization: 'Bearer unsigned.fixture.signature' },
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', orgId);
  state.verify.mockResolvedValue({
    client: { from: state.from },
    user: { id: userId },
  });
  state.from.mockImplementation((table: string) =>
    result(table === 'organization_memberships' ? [membership] : [company]),
  );
  state.context.mockResolvedValue({
    userId,
    organizationId: orgId,
    membershipId,
    membershipStatus: 'active',
    roles: [],
    grants: [],
    entitlements: [],
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('universal organization selection', () => {
  it('lists only the verified user active memberships and minimal company fields', async () => {
    const memberships = result([membership]);
    const organizations = result([company]);
    state.from.mockImplementation((table: string) =>
      table === 'organization_memberships' ? memberships : organizations,
    );
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(memberships.eq).toHaveBeenCalledWith('user_id', userId);
    expect(memberships.eq).toHaveBeenCalledWith('status', 'active');
    expect(memberships.in).toHaveBeenCalledWith('organization_id', [orgId]);
    expect(organizations.in).toHaveBeenCalledWith('id', [orgId]);
    expect(organizations.select).toHaveBeenCalledWith('id,name,slug,status');
    expect(await response.json()).toEqual({
      version: 1,
      user: { id: userId },
      organizations: [{ ...company, membershipId }],
      pagination: { hasMore: false, nextCursor: null },
      activeContext: null,
    });
  });

  it('verifies an explicit organization choice against current membership', async () => {
    const response = await GET(request('?organizationId=' + orgId));
    expect(response.status).toBe(200);
    expect(state.context).toHaveBeenCalledExactlyOnceWith(orgId);
    expect((await response.json()).activeContext.organizationId).toBe(orgId);
    expect((await GET(request('?organizationId=' + otherId))).status).toBe(403);
  });

  it('does not admit a revoked membership or a different user returned by a query', async () => {
    state.from.mockReturnValue(result([{ ...membership, user_id: otherId }]));
    expect((await GET(request())).status).toBe(503);
    state.from.mockReturnValue(result([{ ...membership, status: 'revoked' }]));
    expect((await GET(request())).status).toBe(503);
  });

  it('does not return organization rows outside the current membership page', async () => {
    state.from.mockImplementation((table: string) =>
      result(
        table === 'organization_memberships'
          ? [membership]
          : [{ ...company, id: otherId }],
      ),
    );
    expect((await GET(request())).status).toBe(503);
  });

  it('rejects a membership for a tenant outside the staging allowlist', async () => {
    state.from.mockReturnValue(
      result([{ ...membership, organization_id: otherId }]),
    );
    expect((await GET(request())).status).toBe(503);
  });

  it('does not read any organizations without the explicit staging allowlist', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', undefined);
    expect((await GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.from).not.toHaveBeenCalled();
  });

  it('rejects another account cursor and malformed parameters', async () => {
    const cursor = Buffer.from(
      JSON.stringify({ version: 1, userId: otherId, afterId: orgId }),
    ).toString('base64url');
    expect((await GET(request('?cursor=' + cursor))).status).toBe(400);
    expect((await GET(request('?organizationId=bad'))).status).toBe(400);
    expect((await GET(request('?access_token=must-not-use-url'))).status).toBe(
      400,
    );
  });

  it('returns an empty company directory for a user without active memberships', async () => {
    state.from.mockReturnValue(result([]));
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect((await response.json()).organizations).toEqual([]);
    expect(state.from).toHaveBeenCalledExactlyOnceWith(
      'organization_memberships',
    );
  });
});
