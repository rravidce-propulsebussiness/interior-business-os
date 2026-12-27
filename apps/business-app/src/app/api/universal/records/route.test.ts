import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  cookieUser: vi.fn(),
  from: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createVerifiedBearerDatabase: state.verify,
}));
vi.mock('@business-os/database/repository', () => ({
  createRepository: () => ({
    user: state.cookieUser,
    context: state.context,
    platformContext: vi.fn(),
    hasEntitlement: vi.fn(),
  }),
}));

import { GET } from './route';
import { encodeUniversalPageCursor } from '../../../../lib/universal-directory';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherOrg = '33333333-3333-4333-8333-333333333333';
const firstId = '44444444-4444-4444-8444-444444444444';
const secondId = '55555555-5555-4555-8555-555555555555';
const origin = 'https://staging.example.invalid';
const token = 'unsigned.fixture.signature';
const context = {
  userId,
  organizationId,
  membershipId: '66666666-6666-4666-8666-666666666666',
  membershipStatus: 'active',
  roles: [],
  grants: [{ permission: 'lead.view', scope: { kind: 'organization' } }],
  entitlements: ['crm'],
  industryKeys: [],
};

function queryResult(data: unknown, error: unknown = null) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    gt: vi.fn(),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data, error }).then(resolve),
  };
  for (const method of ['select', 'eq', 'order', 'limit', 'gt'] as const)
    query[method].mockReturnValue(query);
  state.from.mockReturnValue(query);
  return query;
}

function request(
  query = '',
  headers: Record<string, string> = {},
  bearer = true,
) {
  return new Request(
    `${origin}/api/universal/records?organizationId=${organizationId}&entity=leads${query}`,
    {
      headers: {
        ...(bearer ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', organizationId);
  state.verify.mockResolvedValue({
    client: { from: state.from },
    user: { id: userId },
  });
  state.context.mockResolvedValue(context);
  queryResult([{ id: firstId, organization_id: organizationId, name: 'Lead' }]);
});
afterEach(() => vi.unstubAllEnvs());

describe('staging universal directory boundary', () => {
  it.each(['production', undefined, 'test'])(
    'stays disabled in APP_ENV=%s even with a valid token',
    async (value) => {
      vi.stubEnv('APP_ENV', value);
      const response = await GET(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'UNAVAILABLE' });
      expect(state.verify).not.toHaveBeenCalled();
    },
  );

  it('requires the explicit staging gate', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false');
    expect((await GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'not-an-id', organizationId + ',' + organizationId])(
    'requires a valid, explicit staging tenant allowlist before authentication',
    async (value) => {
      vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', value);
      expect((await GET(request())).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.context).not.toHaveBeenCalled();
      expect(state.from).not.toHaveBeenCalled();
    },
  );

  it('denies a real tenant outside the test allowlist before context or table reads', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', otherOrg);
    expect((await GET(request())).status).toBe(403);
    expect(state.context).not.toHaveBeenCalled();
    expect(state.from).not.toHaveBeenCalled();
  });

  it('never accepts an ambient cookie in place of a bearer token', async () => {
    expect(
      (
        await GET(
          request('', { cookie: 'business-os-organization=other' }, false),
        )
      ).status,
    ).toBe(401);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.cookieUser).not.toHaveBeenCalled();
  });

  it.each([
    { origin: 'https://attacker.example.invalid' },
    { origin, 'sec-fetch-site': 'cross-site' },
    { origin: 'null' },
  ])('rejects foreign browser origin metadata', async (headers) => {
    expect((await GET(request('', headers))).status).toBe(403);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it('ignores cookie identity and binds RLS reads to the verified user and org', async () => {
    const query = queryResult([
      { id: firstId, organization_id: organizationId, name: 'Lead' },
    ]);
    const response = await GET(
      request('', { origin, cookie: 'business-os-organization=' + otherOrg }),
    );
    expect(response.status).toBe(200);
    expect(state.verify).toHaveBeenCalledExactlyOnceWith(token);
    expect(state.context).toHaveBeenCalledExactlyOnceWith(organizationId);
    expect(state.cookieUser).not.toHaveBeenCalled();
    expect(state.from).toHaveBeenCalledExactlyOnceWith('leads');
    expect(query.eq).toHaveBeenCalledWith('organization_id', organizationId);
    expect(query.limit).toHaveBeenCalledWith(51);
    expect(query.select).toHaveBeenCalledWith(expect.not.stringContaining('*'));
    const body = await response.json();
    expect(body.scope).toEqual({ userId, organizationId });
    expect(body.snapshot).toEqual({
      kind: 'directory-page',
      complete: false,
      deletionsAuthoritative: false,
    });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it.each([
    { ...context, userId: otherOrg },
    { ...context, organizationId: otherOrg },
    { ...context, membershipStatus: 'revoked' },
    { ...context, grants: [] },
    { ...context, entitlements: [] },
    null,
  ])('fails closed for revoked or mismatched authorization', async (value) => {
    state.context.mockResolvedValue(value);
    expect((await GET(request())).status).toBe(403);
    expect(state.from).not.toHaveBeenCalled();
  });

  it('rechecks permissions on every request after revocation', async () => {
    expect((await GET(request())).status).toBe(200);
    state.context.mockResolvedValue({ ...context, grants: [] });
    expect((await GET(request())).status).toBe(403);
    expect(state.context).toHaveBeenCalledTimes(2);
  });

  it.each([
    '&pageSize=101',
    '&pageSize=0',
    '&pageSize=-1',
    '&pageSize=5.5',
    '&pageSize=5&entity=customers',
    '&columns=*',
    '&cursor=',
    '&cursor=' + 'x'.repeat(1025),
  ])('rejects invalid or duplicate query fields %s', async (query) => {
    expect((await GET(request(query))).status).toBe(400);
    expect(state.from).not.toHaveBeenCalled();
  });

  it('returns bounded keyset pages with a scoped cursor', async () => {
    queryResult([
      { id: firstId, organization_id: organizationId },
      { id: secondId, organization_id: organizationId },
    ]);
    const body = await (await GET(request('&pageSize=1'))).json();
    expect(body.records).toHaveLength(1);
    expect(body.pagination.hasMore).toBe(true);
    const next = queryResult([
      { id: secondId, organization_id: organizationId },
    ]);
    const second = await (
      await GET(request('&pageSize=1&cursor=' + body.pagination.nextCursor))
    ).json();
    expect(next.gt).toHaveBeenCalledWith('id', firstId);
    expect(second.pagination).toEqual({ hasMore: false, nextCursor: null });
    expect(second.snapshot.deletionsAuthoritative).toBe(false);
  });

  it.each([
    { userId: otherOrg, organizationId, entity: 'leads' as const },
    { userId, organizationId: otherOrg, entity: 'leads' as const },
    { userId, organizationId, entity: 'customers' as const },
  ])('rejects a cursor from another user/org/entity', async (scope) => {
    const cursor = encodeUniversalPageCursor({
      version: 1,
      ...scope,
      afterId: firstId,
    });
    expect((await GET(request('&cursor=' + cursor))).status).toBe(400);
    expect(state.from).not.toHaveBeenCalled();
  });

  it('rejects malformed cursor JSON', async () => {
    expect((await GET(request('&cursor=bm90LWpzb24'))).status).toBe(400);
    expect(state.from).not.toHaveBeenCalled();
  });

  it('does not serialize an unexpectedly returned row from another tenant', async () => {
    queryResult([
      { id: firstId, organization_id: otherOrg, name: 'private-row' },
    ]);
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private-row');
  });

  it('preserves RLS denial and keeps provider failures separate from sign-out', async () => {
    queryResult(null, { code: '42501' });
    expect((await GET(request())).status).toBe(403);
    state.verify.mockRejectedValueOnce(new DomainError('UNAUTHENTICATED'));
    expect((await GET(request())).status).toBe(401);
    state.verify.mockRejectedValueOnce(new Error('provider private detail'));
    const unavailable = await GET(request());
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain('provider private detail');
  });
});
