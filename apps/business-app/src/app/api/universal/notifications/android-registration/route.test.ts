import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  rpc: vi.fn(),
  cookies: vi.fn(),
  credentials: vi.fn(),
  owner: vi.fn(),
  afterInsert: vi.fn(),
  rows: new Map<string, Record<string, string>>(),
  databaseError: null as null | { message: string },
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createVerifiedBearerDatabase: state.verify,
  createOwnerProvisioningDatabase: state.owner,
}));
vi.mock('@business-os/database/repository', () => ({
  createRepository: () => ({
    user: vi.fn(),
    context: state.context,
    platformContext: vi.fn(),
    hasEntitlement: vi.fn(),
  }),
}));
vi.mock('@business-os/auth/server', () => ({ serverServices: state.cookies }));
vi.mock('@/lib/android-push-config', () => ({
  androidPushCredentials: state.credentials,
}));

import { POST } from './route';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const membershipId = '55555555-5555-4555-8555-555555555555';
const token = 'fake_fcm_device_token_fixture';
const origin = 'https://staging.example.invalid';
const context = {
  userId,
  organizationId,
  membershipId,
  membershipStatus: 'active',
  roles: [],
  grants: [{ permission: 'lead.view', scope: { kind: 'organization' } }],
  entitlements: ['crm'],
  industryKeys: [],
};
type QueryResult = {
  data: Record<string, string> | null;
  error: typeof state.databaseError;
};
class RegistryQuery {
  kind = 'select';
  filters: [string, string][] = [];
  changes: Record<string, string> = {};
  select() {
    return this;
  }
  delete() {
    this.kind = 'delete';
    return this;
  }
  update(changes: Record<string, string>) {
    this.kind = 'update';
    this.changes = changes;
    return this;
  }
  eq(key: string, value: string) {
    this.filters.push([key, value]);
    return this;
  }
  async upsert(
    row: Record<string, string>,
    options: { ignoreDuplicates?: boolean },
  ) {
    if (state.databaseError) return { error: state.databaseError };
    if (!options.ignoreDuplicates || !state.rows.has(row.token!))
      state.rows.set(row.token!, { ...row });
    state.afterInsert();
    return { error: null };
  }
  async execute(): Promise<QueryResult> {
    if (state.databaseError) return { data: null, error: state.databaseError };
    const row = [...state.rows.values()].find((value) =>
      this.filters.every(([key, expected]) => value[key] === expected),
    );
    if (row && this.kind === 'delete') state.rows.delete(row.token!);
    if (row && this.kind === 'update') Object.assign(row, this.changes);
    return { data: row ? { ...row } : null, error: null };
  }
  maybeSingle() {
    return this.execute();
  }
  then<T>(done: (result: QueryResult) => T | PromiseLike<T>) {
    return this.execute().then(done);
  }
}
function envelope(action = 'subscribe') {
  return {
    version: 1,
    requestId,
    scope: { userId, organizationId },
    action,
    device: { platform: 'android', provider: 'fcm', token },
  };
}
function raw(body: BodyInit, headers: Record<string, string> = {}, query = '') {
  return new Request(
    origin + '/api/universal/notifications/android-registration' + query,
    {
      method: 'POST',
      body,
      duplex: 'half',
      headers: {
        authorization: 'Bearer unsigned.fixture.signature',
        'content-type': 'application/json',
        ...headers,
      },
    } as RequestInit,
  );
}
function request(
  body: unknown = envelope(),
  headers: Record<string, string> = {},
  query = '',
) {
  return raw(JSON.stringify(body), headers, query);
}
beforeEach(() => {
  vi.resetAllMocks();
  state.rows.clear();
  state.databaseError = null;
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', organizationId);
  vi.stubEnv('APP_ORIGIN', origin);
  state.verify.mockResolvedValue({
    user: { id: userId },
    client: { rpc: state.rpc },
  });
  state.context.mockResolvedValue(structuredClone(context));
  state.rpc.mockResolvedValue({
    data: { manager: true, line: null, roles: [] },
    error: null,
  });
  state.credentials.mockReturnValue({ configured: true });
  state.owner.mockReturnValue({ from: () => new RegistryQuery() });
});
afterEach(() => vi.unstubAllEnvs());

describe('fixed staged Android registration', () => {
  it('registers an explicitly allowed scope and returns no device token or provider details', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({
      version: 1,
      requestId,
      scope: { userId, organizationId },
      action: 'subscribe',
      subscribed: true,
    });
    expect(state.rows.get(token)).toMatchObject({
      token,
      user_id: userId,
      organization_id: organizationId,
    });
    expect(state.rpc).toHaveBeenCalledWith('whatsapp_access', {
      p_org: organizationId,
    });
    expect(state.cookies).not.toHaveBeenCalled();
  });
  it('accepts the canonical assigned-line alternative without requiring a manager role', async () => {
    state.rpc.mockResolvedValue({
      data: { manager: false, line: otherId, roles: [] },
      error: null,
    });
    state.context.mockResolvedValue({
      ...context,
      grants: [],
      entitlements: [],
    });
    expect((await POST(request())).status).toBe(200);
  });
  it('accepts current organization CRM read permission and entitlement when WhatsApp access is unavailable', async () => {
    state.rpc.mockResolvedValue({
      data: null,
      error: { message: 'private details' },
    });
    expect((await POST(request())).status).toBe(200);
    expect(state.context).toHaveBeenCalledTimes(2);
  });
  it.each([
    { ...context, grants: [] },
    { ...context, entitlements: [] },
    {
      ...context,
      grants: [
        {
          permission: 'lead.view',
          scope: { kind: 'branch', branchId: otherId },
        },
      ],
    },
  ])(
    'denies missing or branch-only CRM authority before opening the registry',
    async (value) => {
      state.rpc.mockResolvedValue({
        data: { manager: false, line: null, roles: [] },
        error: null,
      });
      state.context.mockResolvedValue(value);
      expect((await POST(request())).status).toBe(403);
      expect(state.owner).not.toHaveBeenCalled();
    },
  );
  it.each(['subscribe', 'status', 'unsubscribe'])(
    'denies %s for an unenrolled organization before permission/registry reads',
    async (action) => {
      const body = envelope(action);
      body.scope.organizationId = otherId;
      expect((await POST(request(body))).status).toBe(403);
      expect(state.context).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
      expect(state.owner).not.toHaveBeenCalled();
    },
  );
  it.each(['subscribe', 'status', 'unsubscribe'])(
    'denies %s when the scope user differs from the provider identity',
    async (action) => {
      const body = envelope(action);
      body.scope.userId = otherId;
      expect((await POST(request(body))).status).toBe(403);
      expect(state.owner).not.toHaveBeenCalled();
    },
  );
  it('denies revoked membership and provider identity before registry access', async () => {
    state.context.mockResolvedValue({
      ...context,
      membershipStatus: 'revoked',
    });
    expect((await POST(request())).status).toBe(403);
    state.verify.mockRejectedValue(new DomainError('UNAUTHENTICATED'));
    expect((await POST(request())).status).toBe(401);
    expect(state.owner).not.toHaveBeenCalled();
  });
  it.each(['production', ''])(
    'fails closed outside staging/development: %s',
    async (env) => {
      vi.stubEnv('APP_ENV', env);
      expect((await POST(request())).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it('fails closed without the explicit staging switch or valid allowlist', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false');
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', '');
    expect((await POST(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each([
    { origin: 'https://foreign.invalid' },
    { 'sec-fetch-site': 'cross-site' },
  ])('rejects foreign browser origins', async (headers) => {
    expect((await POST(request(envelope(), headers))).status).toBe(403);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it('accepts the canonical same-origin browser with bearer and rejects cookie-only requests', async () => {
    expect((await POST(request(envelope(), { origin }))).status).toBe(200);
    state.owner.mockClear();
    expect(
      (
        await POST(
          request(envelope(), {
            authorization: '',
            cookie: 'fake=browser_session',
          }),
        )
      ).status,
    ).toBe(401);
    expect(state.owner).not.toHaveBeenCalled();
  });
  it.each([
    null,
    {},
    { ...envelope(), version: 2 },
    { ...envelope(), action: 'transfer' },
    { ...envelope(), requestId: 'invalid' },
    { ...envelope(), extra: true },
    {
      ...envelope(),
      device: { ...envelope().device, platform: 'ios', provider: 'apns' },
    },
    { ...envelope(), device: { ...envelope().device, token: 'short' } },
    {
      ...envelope(),
      device: { ...envelope().device, token: 'x'.repeat(4097) },
    },
    {
      ...envelope(),
      device: { ...envelope().device, token: 'invalid space in device token' },
    },
  ])(
    'rejects malformed or unsupported payload %# without authorization work',
    async (body) => {
      expect((await POST(request(body))).status).toBe(400);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it('bounds the actual streamed body without trusting Content-Length', async () => {
    const oversized = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(' '.repeat(8193)));
        controller.close();
      },
    });
    expect((await POST(raw(oversized))).status).toBe(413);
    expect(
      (await POST(request(envelope(), { 'content-length': '1' }))).status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it('rejects compression, non-JSON media, malformed UTF-8 and unknown query fields', async () => {
    expect(
      (await POST(request(envelope(), { 'content-encoding': 'gzip' }))).status,
    ).toBe(415);
    expect(
      (await POST(request(envelope(), { 'content-type': 'text/plain' })))
        .status,
    ).toBe(415);
    expect((await POST(raw(new Uint8Array([255])))).status).toBe(400);
    expect(
      (await POST(request(envelope(), {}, '?organizationId=' + organizationId)))
        .status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each([
    { user_id: userId, organization_id: otherId },
    { user_id: otherId, organization_id: organizationId },
  ])(
    'cannot move, read or remove a token owned outside the exact scope',
    async (foreign) => {
      const row = { ...foreign, token, updated_at: '2026-01-01T00:00:00Z' };
      state.rows.set(token, row);
      expect((await POST(request())).status).toBe(409);
      expect(state.rows.get(token)).toEqual(row);
      expect(
        await (await POST(request(envelope('status')))).json(),
      ).toMatchObject({ subscribed: false });
      expect(
        await (await POST(request(envelope('unsubscribe')))).json(),
      ).toMatchObject({ subscribed: false });
      expect(state.rows.get(token)).toEqual(row);
    },
  );
  it('does not refresh another owner when a legacy registration changes ownership between insert and refresh', async () => {
    const foreign = {
      token,
      user_id: otherId,
      organization_id: otherId,
      updated_at: '2026-01-01T00:00:00Z',
    };
    state.afterInsert.mockImplementation(() =>
      state.rows.set(token, { ...foreign }),
    );
    expect((await POST(request())).status).toBe(409);
    expect(state.rows.get(token)).toEqual(foreign);
  });
  it('reads and refreshes its own registration, then unregisters only its own exact scope', async () => {
    expect((await POST(request())).status).toBe(200);
    expect((await POST(request())).status).toBe(200);
    expect(
      await (await POST(request(envelope('status')))).json(),
    ).toMatchObject({ subscribed: true });
    expect(
      await (await POST(request(envelope('unsubscribe')))).json(),
    ).toMatchObject({ subscribed: false });
    expect(state.rows.size).toBe(0);
  });
  it('permits explicit scoped removal without FCM credentials but cannot register or read configured status', async () => {
    state.credentials.mockReturnValue(null);
    state.rows.set(token, {
      token,
      user_id: userId,
      organization_id: organizationId,
    });
    expect((await POST(request())).status).toBe(503);
    expect((await POST(request(envelope('status')))).status).toBe(503);
    expect((await POST(request(envelope('unsubscribe')))).status).toBe(200);
    expect(state.rows.size).toBe(0);
  });
  it.each(['subscribe', 'status', 'unsubscribe'])(
    'suppresses private database details for %s failures',
    async (action) => {
      state.databaseError = {
        message: 'sensitive device/provider fixture details',
      };
      const response = await POST(request(envelope(action)));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'UNAVAILABLE' });
    },
  );
});
