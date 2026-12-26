import { describe, expect, it, vi } from 'vitest';
import type { AuthConfiguration } from './config';
import { SessionEpoch } from './session-epoch';
import { ScopedApiTransport, type UniversalFetch } from './scoped-api';

const user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const company = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherCompany = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.test',
    supabaseUrl: 'https://testprojectref.supabase.co',
    projectRef: 'testprojectref',
    publishableKey: 'sb_publishable_test',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
function page() {
  return {
    version: 1,
    scope: { userId: user, organizationId: company },
    entity: 'customers',
    records: [
      {
        id,
        organization_id: company,
        version: 1,
        updated_at: '2026-12-25T00:00:00Z',
        display_name: 'Test customer',
      },
    ],
    pagination: { nextCursor: null, hasMore: false },
    snapshot: {
      kind: 'directory-page',
      complete: false,
      deletionsAuthoritative: false,
    },
  };
}
function fixture() {
  const scope = new SessionEpoch();
  scope.set(user, company);
  const getAccessToken = vi.fn(async () => 'header.payload.signature');
  const fetcher = vi.fn<UniversalFetch>(async () => Response.json(page()));
  return {
    scope,
    fetcher,
    getAccessToken,
    api: new ScopedApiTransport(
      configuration,
      { scope, getAccessToken },
      fetcher,
    ),
  };
}

describe('scoped bearer directory transport', () => {
  it('sends one explicit cookie-free GET, validates row scope and preserves incomplete page semantics', async () => {
    const { api, fetcher } = fixture();
    const result = await api.records({
      organizationId: company,
      entity: 'customers',
      pageSize: 25,
    });
    expect(result.snapshot).toEqual({
      kind: 'directory-page',
      complete: false,
      deletionsAuthoritative: false,
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(new URL(String(url)).pathname).toBe('/api/universal/records');
    expect(new URL(String(url)).searchParams.get('organizationId')).toBe(
      company,
    );
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer header.payload.signature' },
    });
    expect(init?.body).toBeUndefined();
  });
  it('does not contact the network for a different requested company', async () => {
    const { api, fetcher, getAccessToken } = fixture();
    await expect(
      api.records({ organizationId: otherCompany, entity: 'customers' }),
    ).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(getAccessToken).not.toHaveBeenCalled();
  });
  it('aborts and rejects a late page when the company changes', async () => {
    const { api, fetcher, scope } = fixture();
    let resolve!: (response: Response) => void;
    fetcher.mockReturnValueOnce(
      new Promise<Response>((done) => {
        resolve = done;
      }),
    );
    const request = api.records({
      organizationId: company,
      entity: 'customers',
    });
    const rejected = expect(request).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    scope.set(user, otherCompany);
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    resolve(Response.json(page()));
    await rejected;
  });
  it('does not retry 401s, server failures, or uncertain network outcomes', async () => {
    for (const response of [
      new Response('', { status: 401 }),
      new Response('', { status: 503 }),
      new Error('unknown network outcome'),
    ]) {
      const { api, fetcher } = fixture();
      if (response instanceof Error) fetcher.mockRejectedValueOnce(response);
      else fetcher.mockResolvedValueOnce(response);
      await expect(
        api.records({ organizationId: company, entity: 'customers' }),
      ).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledOnce();
    }
  });
  it('rejects cross-scope rows, wrong users, unsafe versions, duplicate IDs and deletion authority', async () => {
    const cases = [
      { ...page(), scope: { userId: id, organizationId: company } },
      {
        ...page(),
        records: [{ ...page().records[0], organization_id: otherCompany }],
      },
      {
        ...page(),
        records: [
          { ...page().records[0], version: Number.MAX_SAFE_INTEGER + 1 },
        ],
      },
      { ...page(), records: [page().records[0], page().records[0]] },
      {
        ...page(),
        snapshot: {
          kind: 'directory-page',
          complete: true,
          deletionsAuthoritative: true,
        },
      },
    ];
    for (const value of cases) {
      const { api, fetcher } = fixture();
      fetcher.mockResolvedValueOnce(Response.json(value));
      await expect(
        api.records({ organizationId: company, entity: 'customers' }),
      ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
  });
  it('bounds response content and refuses prototype keys before rows reach storage', async () => {
    const { api, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(
      Response.json(page(), { headers: { 'content-length': '3000000' } }),
    );
    await expect(
      api.records({ organizationId: company, entity: 'customers' }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    fetcher.mockResolvedValueOnce(
      new Response('{"__proto__":{}}', {
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(
      api.records({ organizationId: company, entity: 'customers' }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('validates session identity and server-resolved membership without inventing a lease', async () => {
    const { api, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(
      Response.json({
        version: 1,
        user: { id: user, email: 'person@example.test' },
        organizations: [
          {
            id: company,
            membershipId: id,
            name: 'Test company',
            slug: 'test-company',
            status: 'active',
          },
        ],
        pagination: { nextCursor: null, hasMore: false },
        activeContext: {
          userId: user,
          organizationId: company,
          membershipStatus: 'active',
          grants: [
            { permission: 'customer.view', scope: { kind: 'organization' } },
          ],
          entitlements: ['crm'],
        },
      }),
    );
    const result = await api.session({ organizationId: company });
    expect(result.activeContext?.organizationId).toBe(company);
    expect(result).not.toHaveProperty('lease');
  });
});
