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

import { GET } from './route';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const recordId = '44444444-4444-4444-8444-444444444444';
const requestId = '55555555-5555-4555-8555-555555555555';
const membershipId = '66666666-6666-4666-8666-666666666666';
const origin = 'https://staging.example.invalid';
const token = 'unsigned.fixture.signature';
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
  issuer: 'business-os/universal-lead-read-v1',
  scope,
  context,
  fingerprint: 'a'.repeat(64),
  epochs: { tenant: recordId, global: otherId, staging: membershipId },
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
const lead = {
  id: recordId,
  organization_id: organizationId,
  version: 1,
  updated_at: '2026-12-25T11:00:00+00:00',
  lead_number: 'L-1',
  name: 'Staging lead',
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
function fixture() {
  return structuredClone({
    version: 1,
    scope,
    authority: grant,
    snapshot: {
      kind: 'snapshot',
      domain: 'lead',
      projection: 'lead-root-v1',
      complete: true,
      deletionsAuthoritative: true,
      cursor: { generation: otherId, revision: '9007199254740993' },
      floorRevision: '0',
      recordCount: 1,
      records: [lead],
    },
  });
}
function respond(
  snapshot: unknown = fixture(),
  latest: unknown = {
    ...structuredClone(grant),
    observedAt: '2026-12-25T12:00:01.000Z',
    expiresAt: '2026-12-25T12:15:01.000Z',
  },
) {
  state.rpc.mockImplementation(async (name: string) => ({
    data: name === 'universal_lead_snapshot' ? snapshot : latest,
    error: null,
  }));
}
function request(
  query = `organizationId=${organizationId}&requestId=${requestId}`,
  headers: Record<string, string> = {},
  bearer = true,
) {
  return new Request(`${origin}/api/universal/leads/snapshot?${query}`, {
    headers: {
      ...(bearer ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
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

describe('staging authoritative lead snapshot boundary', () => {
  it.each(['production', undefined, 'test'])(
    'does not authenticate or query in APP_ENV=%s',
    async (value) => {
      vi.stubEnv('APP_ENV', value);
      expect((await GET(request())).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, '', 'not-an-id', organizationId + ',' + organizationId])(
    'requires a valid explicit tenant allowlist (%s)',
    async (value) => {
      vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', value);
      expect((await GET(request())).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it('requires the explicit staging enablement gate', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false');
    expect((await GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it('rejects a tenant outside the reviewed allowlist before RPCs', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', otherId);
    expect((await GET(request())).status).toBe(403);
    expect(state.context).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('cannot replace bearer verification with ambient cookies', async () => {
    expect(
      (await GET(request(undefined, { cookie: 'session=fixture' }, false)))
        .status,
    ).toBe(401);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.cookieUser).not.toHaveBeenCalled();
  });
  it.each([
    '',
    `organizationId=${organizationId}`,
    `organizationId=${organizationId}&requestId=bad`,
    `organizationId=${organizationId}&requestId=${requestId}&requestId=${otherId}`,
    `organizationId=${organizationId}&requestId=${requestId}&after=0`,
    `organizationId=${organizationId}&requestId=${requestId}&domain=customer`,
  ])(
    'rejects incomplete, repeated and unsupported queries (%s)',
    async (query) => {
      expect((await GET(request(query))).status).toBe(400);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it.each([
    { origin: 'https://other.example.invalid' },
    { origin, 'sec-fetch-site': 'cross-site' },
    { origin: 'null' },
  ])('rejects foreign origin metadata', async (headers) => {
    expect((await GET(request(undefined, headers))).status).toBe(403);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each([
    { ...context, userId: otherId },
    { ...context, organizationId: otherId },
    { ...context, membershipStatus: 'revoked' },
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
    'requires current org-wide lead permission and CRM entitlement',
    async (value) => {
      state.context.mockResolvedValue(value);
      expect((await GET(request())).status).toBe(403);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );
  it('binds an exact complete snapshot to the request and never extends its deadline', async () => {
    const response = await GET(request(undefined, { cookie: 'other=tenant' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...fixture(), requestId });
    expect(state.verify).toHaveBeenCalledTimes(2);
    expect(state.verify).toHaveBeenNthCalledWith(1, token);
    expect(state.verify).toHaveBeenNthCalledWith(2, token);
    expect(state.context).toHaveBeenCalledTimes(2);
    expect(state.rpc.mock.calls).toEqual([
      ['universal_lead_snapshot', { p_org: organizationId }],
      ['universal_lead_authority', { p_org: organizationId }],
    ]);
    expect(state.cookieUser).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('preserves an authoritative empty set and its real decimal cursor', async () => {
    const value = fixture();
    value.snapshot.records = [];
    value.snapshot.recordCount = 0;
    respond(value);
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect((await response.json()).snapshot).toEqual(value.snapshot);
  });
  it('preserves additional branch grants without flattening their scope', async () => {
    const value = fixture();
    const additional = {
      permission: 'lead.edit',
      scope: { kind: 'branch', branchId: otherId },
    };
    const scopedContext = {
      ...structuredClone(context),
      grants: [...context.grants, additional],
    };
    state.context.mockResolvedValue(scopedContext);
    Object.assign(value.authority, { context: scopedContext });
    respond(value, { ...structuredClone(grant), context: scopedContext });
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect((await response.json()).authority.context.grants).toContainEqual(
      additional,
    );
  });
  it.each(['42501', '40001', '54000', '55000', 'XX000'])(
    'holds failed/incomplete database snapshots (%s)',
    async (code) => {
      state.rpc.mockResolvedValue({ data: null, error: { code } });
      const response = await GET(request());
      expect(response.status).toBe(
        code === '42501' ? 403 : code === '40001' ? 409 : 503,
      );
      expect(await response.text()).not.toContain('records');
      expect(state.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    { complete: false },
    { deletionsAuthoritative: false },
    { kind: 'delta' },
    { projection: 'lead-rich-v1' },
    { domain: 'project' },
    { recordCount: 2 },
    { recordCount: 5001 },
    { cursor: { generation: otherId, revision: '9223372036854775808' } },
    { cursor: { generation: otherId, revision: 2 } },
    { floorRevision: '9007199254740994' },
    { records: [lead, lead], recordCount: 2 },
    { records: [{ ...lead, organization_id: otherId }] },
    { records: [{ ...lead, version: null }] },
    { records: [{ ...lead, stageName: 'Untracked enrichment' }] },
    { records: [{ ...lead, notes: 'x'.repeat(65537) }] },
  ])(
    'rejects incomplete, oversized or mismatched projections',
    async (patch) => {
      const value = fixture();
      Object.assign(value.snapshot, patch);
      respond(value);
      expect((await GET(request())).status).toBe(503);
      expect(state.verify).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects whole-response overflow before accepting authority', async () => {
    const value = fixture();
    value.snapshot.records = Array.from({ length: 100 }, () => ({
      ...lead,
      notes: 'x'.repeat(30000),
    }));
    value.snapshot.recordCount = 100;
    respond(value);
    expect((await GET(request())).status).toBe(503);
    expect(state.verify).toHaveBeenCalledTimes(1);
  });
  it.each([
    { issuer: 'some-other-issuer' },
    { scope: { userId: otherId, organizationId } },
    { expiresAt: grant.observedAt },
    { expiresAt: '2027-01-01T00:00:00Z' },
    { nextEntitlementTransitionAt: '2026-12-25T12:01:00Z' },
    { capabilities: [{ ...grant.capabilities[0], draft: true }] },
  ])('rejects unverified or overbroad authority', async (patch) => {
    const value = fixture();
    Object.assign(value.authority, patch);
    respond(value);
    expect((await GET(request())).status).toBe(503);
  });
  it.each([
    { fingerprint: 'b'.repeat(64) },
    { epochs: { ...grant.epochs, tenant: requestId } },
    { observedAt: '2026-12-25T11:59:59Z' },
    { observedAt: '2026-12-25T12:15:00Z', expiresAt: '2026-12-25T12:30:00Z' },
    { context: { ...context, membershipId: otherId } },
  ])('rejects authority changed during the read', async (patch) => {
    respond(fixture(), { ...structuredClone(grant), ...patch });
    const response = await GET(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'SNAPSHOT_CHANGED' });
  });
  it('rejects provider logout or another account after the body read', async () => {
    state.verify.mockResolvedValueOnce({
      client: { rpc: state.rpc },
      user: { id: userId },
    });
    state.verify.mockResolvedValueOnce({
      client: { rpc: state.rpc },
      user: { id: otherId },
    });
    expect((await GET(request())).status).toBe(401);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects membership loss after the body read without returning old rows', async () => {
    state.context.mockResolvedValueOnce(context);
    state.context.mockRejectedValueOnce(new DomainError('FORBIDDEN'));
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('Staging lead');
  });
  it('sanitizes provider and database failures', async () => {
    state.rpc.mockRejectedValue(new Error('sensitive fixture internals'));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'UNAVAILABLE' });
  });
});
