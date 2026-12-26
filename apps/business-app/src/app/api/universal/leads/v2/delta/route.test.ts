import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  cookieUser: vi.fn(),
  rpc: vi.fn(),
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
import { GET as deltaGET } from './route';
import { GET as snapshotGET } from '../snapshot/route';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const recordId = '44444444-4444-4444-8444-444444444444';
const requestId = '55555555-5555-4555-8555-555555555555';
const membershipId = '66666666-6666-4666-8666-666666666666';
const origin = 'https://staging.example.invalid';
const scope = { userId, organizationId };
const context = {
  ...scope,
  membershipId,
  membershipStatus: 'active',
  roles: [{ id: membershipId, name: 'Reader', branchId: null }],
  grants: [{ permission: 'lead.view', scope: { kind: 'organization' } }],
  entitlements: ['crm'],
  industryKeys: ['interior_design'],
};
const grant = {
  issuer: 'business-os/universal-lead-read-v2',
  scope,
  context,
  fingerprint: 'a'.repeat(64),
  epochs: { authorization: 'b'.repeat(64), staging: membershipId },
  observedAt: '2026-12-25T12:00:00.000Z',
  expiresAt: '2026-12-25T12:15:00.000Z',
  nextEntitlementTransitionAt: null,
  capabilities: [
    {
      domain: 'lead',
      projection: 'lead-root-v1',
      scope: { kind: 'organization' },
      read: true,
    },
  ],
};
const row = {
  id: recordId,
  organization_id: organizationId,
  version: 2,
  updated_at: '2026-12-25T11:59:00.000Z',
  lead_number: 'Fixture',
  name: 'Read fixture',
  phone: '',
  email: '',
  location: '',
  lifecycle: 'open',
  stage_id: otherId,
  source_id: otherId,
  assigned_to: null,
  branch_id: null,
  priority: 'normal',
  next_follow_up_at: null,
  notes: '',
};
const expected = {
  cursor: { generation: otherId, revision: '9007199254740993' },
  authorityFingerprint: grant.fingerprint,
  epochs: grant.epochs,
};
function bootstrap() {
  return structuredClone({
    version: 2,
    scope,
    authority: grant,
    snapshot: {
      kind: 'snapshot',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: expected.cursor,
      floorRevision: '0',
      recordCount: 1,
      records: [row],
    },
  });
}
function delta() {
  return structuredClone({
    version: 2,
    scope,
    authority: grant,
    expected,
    limit: 2,
    delta: {
      kind: 'delta',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: { generation: otherId, revision: '9007199254740994' },
      headRevision: '9007199254740994',
      floorRevision: '0',
      hasMore: false,
      changeCount: 1,
      changes: [{ recordId, revision: '9007199254740994', action: 'upsert' }],
      recordCount: 1,
      records: [row],
    },
  });
}
function set<T>(object: T, path: string, value: unknown): T {
  const result = structuredClone(object);
  const keys = path.split('.');
  let target = result as Record<string, unknown>;
  for (const key of keys.slice(0, -1))
    target = target[key] as Record<string, unknown>;
  target[keys.at(-1)!] = value;
  return result;
}
function respond(
  primary?: unknown,
  latest: unknown = {
    ...structuredClone(grant),
    observedAt: '2026-12-25T12:00:01.000Z',
    expiresAt: '2026-12-25T12:15:01.000Z',
  },
) {
  state.rpc.mockImplementation(async (name: string) => ({
    data:
      name === 'universal_lead_read_v2_authority'
        ? latest
        : (primary ??
          (name === 'universal_lead_read_v2_snapshot' ? bootstrap() : delta())),
    error: null,
  }));
}
const baseQuery = { organizationId, requestId };
const deltaQuery = {
  ...baseQuery,
  generation: otherId,
  afterRevision: expected.cursor.revision,
  authorityFingerprint: grant.fingerprint,
  authorizationEpoch: grant.epochs.authorization,
  stagingEpoch: membershipId,
  limit: '2',
};
function request(
  kind: 'snapshot' | 'delta',
  query: Record<string, string> = kind === 'snapshot' ? baseQuery : deltaQuery,
  headers: Record<string, string> = {},
  bearer = true,
) {
  return new Request(
    `${origin}/api/universal/leads/v2/${kind}?${new URLSearchParams(query)}`,
    {
      headers: {
        ...(bearer
          ? { authorization: 'Bearer unsigned.fixture.signature' }
          : {}),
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
    client: { rpc: state.rpc },
    user: { id: userId },
  });
  state.context.mockResolvedValue(structuredClone(context));
  respond();
});
afterEach(() => vi.unstubAllEnvs());

describe.each([
  { kind: 'snapshot' as const, get: snapshotGET, raw: bootstrap },
  { kind: 'delta' as const, get: deltaGET, raw: delta },
])('versioned lead $kind authenticated boundary', ({ kind, get, raw }) => {
  it('uses exact public caller RPCs, two provider checks and private no-store headers', async () => {
    const response = await get(request(kind));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...raw(), requestId });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('vary')).toBe('Authorization, Origin');
    expect(state.verify).toHaveBeenCalledTimes(2);
    expect(state.cookieUser).not.toHaveBeenCalled();
    expect(state.rpc).toHaveBeenLastCalledWith(
      'universal_lead_read_v2_authority',
      { p_org: organizationId },
    );
  });
  it.each(['production', 'test', undefined])(
    'fails closed before verification in APP_ENV=%s',
    async (value) => {
      vi.stubEnv('APP_ENV', value);
      expect((await get(request(kind))).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, '', 'bad', organizationId + ',' + organizationId])(
    'rejects invalid private tenant configuration %s',
    async (value) => {
      vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', value);
      expect((await get(request(kind))).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it('requires explicit staging enablement and the exact allowed organization', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false');
    expect((await get(request(kind))).status).toBe(503);
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', otherId);
    expect((await get(request(kind))).status).toBe(403);
    expect(state.context).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('cannot use ambient cookies as bearer authorization', async () => {
    expect(
      (
        await get(
          request(kind, undefined, { cookie: 'session=fixture' }, false),
        )
      ).status,
    ).toBe(401);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.cookieUser).not.toHaveBeenCalled();
  });
  it.each([
    { origin: 'https://other.example.invalid' },
    { 'sec-fetch-site': 'cross-site' },
    { authorization: 'Bearer invalid' },
  ])('rejects invalid origin/token headers %s', async (headers) => {
    expect([401, 403]).toContain(
      (await get(request(kind, undefined, headers))).status,
    );
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('allows the configured same-origin browser boundary', async () => {
    expect(
      (
        await get(
          request(kind, undefined, { origin, 'sec-fetch-site': 'same-origin' }),
        )
      ).status,
    ).toBe(200);
  });
  it.each([
    { ...context, grants: [] },
    { ...context, entitlements: [] },
    {
      ...context,
      grants: [
        {
          permission: 'lead.view',
          scope: { kind: 'branch', branchId: recordId },
        },
      ],
    },
  ])(
    'requires current canonical organization-wide CRM view authority',
    async (denied) => {
      state.context.mockResolvedValue(denied);
      expect((await get(request(kind))).status).toBe(403);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );
  it('rejects extra/duplicate query fields before provider verification', async () => {
    const extra = new URL(request(kind).url);
    extra.searchParams.append('domain', 'customer');
    expect(
      (await get(new Request(extra, { headers: request(kind).headers })))
        .status,
    ).toBe(400);
    const duplicate = new URL(request(kind).url);
    duplicate.searchParams.append('requestId', otherId);
    expect(
      (await get(new Request(duplicate, { headers: request(kind).headers })))
        .status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each([
    ['42501', 403],
    ['40001', 409],
    ['54000', 413],
    ['XX000', 503],
  ] as const)(
    'maps SQL %s without returning its message',
    async (code, status) => {
      state.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'sensitive row details' },
      });
      const response = await get(request(kind));
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain('sensitive');
    },
  );
  it('rechecks the provider and never returns rows to a replaced identity', async () => {
    state.verify
      .mockResolvedValueOnce({
        client: { rpc: state.rpc },
        user: { id: userId },
      })
      .mockResolvedValueOnce({
        client: { rpc: state.rpc },
        user: { id: otherId },
      });
    const response = await get(request(kind));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'UNAUTHENTICATED' });
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it('drops data after provider revocation without retrying the read', async () => {
    state.verify
      .mockResolvedValueOnce({
        client: { rpc: state.rpc },
        user: { id: userId },
      })
      .mockRejectedValueOnce(new DomainError('UNAUTHENTICATED'));
    expect((await get(request(kind))).status).toBe(401);
    expect(state.verify).toHaveBeenCalledTimes(2);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it('drops data after membership or CRM permission revocation', async () => {
    state.context
      .mockResolvedValueOnce(context)
      .mockResolvedValueOnce({ ...context, grants: [] });
    expect((await get(request(kind))).status).toBe(403);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['fingerprint', 'c'.repeat(64)],
    ['epochs.authorization', 'c'.repeat(64)],
    ['epochs.staging', recordId],
    ['context.industryKeys', ['changed']],
    ['observedAt', '2026-12-25T11:59:59.999Z'],
  ] as const)(
    'discards an in-flight changed authority at %s',
    async (path, value) => {
      respond(raw(), set(grant, path, value));
      const response = await get(request(kind));
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'READ_CHANGED' });
    },
  );
  it('cannot extend the original database lease using a later fresh deadline', async () => {
    respond(raw(), {
      ...grant,
      observedAt: grant.expiresAt,
      expiresAt: '2026-12-25T12:30:00.000Z',
    });
    expect((await get(request(kind))).status).toBe(409);
  });
  it('compares both canonical HTTP contexts to the database observation', async () => {
    state.context.mockResolvedValueOnce({
      ...context,
      industryKeys: ['changed'],
    });
    expect((await get(request(kind))).status).toBe(409);
    state.context
      .mockReset()
      .mockResolvedValueOnce(context)
      .mockResolvedValueOnce({ ...context, industryKeys: ['changed'] });
    expect((await get(request(kind))).status).toBe(409);
  });
  it.each([
    ['version', 1],
    ['scope.organizationId', otherId],
    ['authority.issuer', 'business-os/universal-lead-read-v1'],
    ['requestId', otherId],
    ['unexpected', true],
  ] as const)(
    'rejects malformed or extra RPC data at %s',
    async (path, value) => {
      respond(set(raw(), path, value));
      expect((await get(request(kind))).status).toBe(503);
    },
  );
});

describe('lead delta exact cursor/query and reset behavior', () => {
  it('passes decimal expected revision and the full epoch tuple to one fixed RPC', async () => {
    expect((await deltaGET(request('delta'))).status).toBe(200);
    expect(state.rpc).toHaveBeenNthCalledWith(
      1,
      'universal_lead_read_v2_delta',
      { p_org: organizationId, p_expected: expected, p_limit: 2 },
    );
  });
  it.each([
    ['afterRevision', '00'],
    ['afterRevision', '-1'],
    ['afterRevision', '1e2'],
    ['afterRevision', '9223372036854775808'],
    ['afterRevision', 'not-decimal'],
    ['generation', 'invalid'],
    ['stagingEpoch', 'invalid'],
    ['authorizationEpoch', 'A'.repeat(64)],
    ['authorityFingerprint', 'short'],
    ['limit', '0'],
    ['limit', '201'],
    ['limit', '2.5'],
    ['limit', '02'],
    ['limit', '1e2'],
  ] as const)('rejects query %s=%s', async (key, value) => {
    expect(
      (await deltaGET(request('delta', { ...deltaQuery, [key]: value })))
        .status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it('defaults an omitted page limit to a bounded100', async () => {
    const query: Record<string, string> = { ...deltaQuery };
    delete query.limit;
    respond({ ...delta(), limit: 100 });
    expect((await deltaGET(request('delta', query))).status).toBe(200);
    expect(state.rpc).toHaveBeenNthCalledWith(
      1,
      'universal_lead_read_v2_delta',
      { p_org: organizationId, p_expected: expected, p_limit: 100 },
    );
  });
  it.each([
    ['expected.cursor.revision', '9007199254740992'],
    ['expected.epochs.authorization', 'c'.repeat(64)],
    ['limit', 3],
    ['delta.cursor.revision', '9007199254740995'],
    ['delta.records.0.organization_id', otherId],
    ['delta.recordCount', 0],
    ['delta.changes.0.action', 'delete'],
    ['delta.records.0.notes', '😀'.repeat(17000)],
  ] as const)(
    'rejects uncorrelated or partial data at %s',
    async (path, value) => {
      respond(set(delta(), path, value));
      expect((await deltaGET(request('delta'))).status).toBe(503);
    },
  );
  it('returns a fresh scoped authority reset without data or cursor advancement', async () => {
    const changed = {
      ...structuredClone(grant),
      fingerprint: 'c'.repeat(64),
      epochs: { ...grant.epochs, authorization: 'd'.repeat(64) },
    };
    const value = {
      ...delta(),
      authority: changed,
      delta: {
        kind: 'reset-required',
        domain: 'lead',
        projection: 'lead-root-v1',
        complete: false,
        deletionsAuthoritative: false,
        reason: 'authority-changed',
        observedCursor: { generation: otherId, revision: '9007199254740994' },
        floorRevision: '0',
      },
    };
    respond(value, { ...changed, observedAt: '2026-12-25T12:00:01.000Z' });
    const response = await deltaGET(request('delta'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...value, requestId });
  });
  it('returns valid generation/floor resets only after fresh final verification', async () => {
    const value = {
      ...delta(),
      delta: {
        kind: 'reset-required',
        domain: 'lead',
        projection: 'lead-root-v1',
        complete: false,
        deletionsAuthoritative: false,
        reason: 'retention-floor',
        observedCursor: { generation: otherId, revision: '9007199254740995' },
        floorRevision: '9007199254740994',
      },
    };
    respond(value);
    expect((await deltaGET(request('delta'))).status).toBe(200);
    expect(state.verify).toHaveBeenCalledTimes(2);
  });
});
