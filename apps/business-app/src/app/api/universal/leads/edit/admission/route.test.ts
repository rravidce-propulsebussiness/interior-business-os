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
const leadId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const marker = '55555555-5555-4555-8555-555555555555';
const branchId = '66666666-6666-4666-8666-666666666666';
const origin = 'https://staging.example.invalid';
const scope = { userId, organizationId };
const context = {
  ...scope,
  membershipId: marker,
  membershipStatus: 'active',
  roles: [{ id: marker, name: 'Editor fixture', branchId: null }],
  grants: [
    { permission: 'lead.view', scope: { kind: 'organization' } },
    { permission: 'lead.manage', scope: { kind: 'organization' } },
  ],
  entitlements: ['crm'],
  industryKeys: [],
};
const observedAt = '2026-12-25T12:00:00.000Z';
type Purpose = 'command' | 'receipt-recovery';
function response(purpose: Purpose = 'command') {
  return structuredClone({
    version: 1,
    scope,
    purpose,
    authority: {
      issuer: 'business-os/universal-lead-edit-admission-v1',
      scope,
      fingerprint: 'a'.repeat(64),
      readAuthority: {
        issuer: 'business-os/universal-lead-read-v2',
        scope,
        context,
        fingerprint: 'b'.repeat(64),
        epochs: { authorization: 'c'.repeat(64), staging: marker },
        observedAt,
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
      },
      editEnrollment: {
        generation: marker,
        reviewedUntil: '2026-12-25T13:00:00.000Z',
      },
      observedAt,
      expiresAt: '2026-12-25T12:05:00.000Z',
      target: {
        leadId,
        branchId: null as string | null,
        currentVersion: 7,
        lifecycle: 'open',
      },
      capabilities: [
        {
          domain: 'lead',
          operation: 'lead_edit',
          scope: {
            kind: 'record',
            id: leadId,
            branchId: null as string | null,
          },
          ...(purpose === 'command'
            ? {
                actions: ['draft:read', 'draft:write', 'command:create'],
                baseVersion: 7,
                fields: ['name', 'phone', 'location', 'notes'],
              }
            : { actions: ['receipt:read'] }),
        },
      ],
    },
    baseline:
      purpose === 'command'
        ? {
            leadId,
            baseVersion: 7,
            fields: {
              name: '  Raw lead  ',
              phone: '+91 90000 00000',
              location: '  Chennai  ',
              notes: 'Line one\n保留🙂\n  End  ',
            },
          }
        : null,
  });
}
function fresh(purpose: Purpose = 'command') {
  const value = response(purpose);
  value.authority.observedAt = value.authority.readAuthority.observedAt =
    '2026-12-25T12:00:01.000Z';
  value.authority.expiresAt = '2026-12-25T12:05:01.000Z';
  value.authority.readAuthority.expiresAt = '2026-12-25T12:15:01.000Z';
  return value;
}
function respond(first: unknown = response(), second: unknown = fresh()) {
  state.rpc.mockReset();
  state.rpc
    .mockResolvedValueOnce({ data: first, error: null })
    .mockResolvedValueOnce({ data: second, error: null });
}
const query = (purpose: Purpose = 'command') => ({
  organizationId,
  requestId,
  leadId,
  purpose,
});
function request(
  values: Record<string, string> = query(),
  headers: Record<string, string> = {},
  bearer = true,
) {
  return new Request(
    `${origin}/api/universal/leads/edit/admission?${new URLSearchParams(values)}`,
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
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED', 'true');
  vi.stubEnv(
    'BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS',
    organizationId,
  );
  state.verify.mockResolvedValue({
    client: { rpc: state.rpc },
    user: { id: userId },
  });
  state.context.mockResolvedValue(structuredClone(context));
  respond();
});
afterEach(() => vi.unstubAllEnvs());

describe.each(['command', 'receipt-recovery'] as const)(
  '%s scoped admission HTTP boundary',
  (purpose) => {
    it('uses two fresh observations, exact fixed RPC and original deadline without any writer', async () => {
      const first = response(purpose);
      respond(first, fresh(purpose));
      const result = await GET(request(query(purpose)));
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ ...first, requestId });
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(result.headers.get('vary')).toBe('Authorization, Origin');
      expect(state.verify).toHaveBeenCalledTimes(2);
      expect(state.cookieUser).not.toHaveBeenCalled();
      expect(state.rpc.mock.calls).toEqual(
        Array.from({ length: 2 }, () => [
          'universal_lead_edit_admission',
          { p_org: organizationId, p_lead: leadId, p_purpose: purpose },
        ]),
      );
    });
    it('requires private write enrollment even for receipt-recovery admission', async () => {
      state.rpc
        .mockReset()
        .mockResolvedValue({ data: null, error: { code: '42501' } });
      expect((await GET(request(query(purpose)))).status).toBe(403);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    });
    it('denies account retirement during the read', async () => {
      respond(response(purpose), fresh(purpose));
      state.verify
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: userId },
        })
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: branchId },
        });
      expect((await GET(request(query(purpose)))).status).toBe(401);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    });
    it('denies revoked membership during final provider/context verification', async () => {
      respond(response(purpose), fresh(purpose));
      state.context
        .mockResolvedValueOnce(structuredClone(context))
        .mockRejectedValueOnce(new DomainError('FORBIDDEN'));
      expect((await GET(request(query(purpose)))).status).toBe(403);
    });
  },
);

describe('purpose and staging isolation', () => {
  it('permits receipt-only recovery after manage loss without a base-version constraint', async () => {
    const readContext = {
      ...structuredClone(context),
      grants: context.grants.filter(
        (grant) => grant.permission === 'lead.view',
      ),
    };
    const first = response('receipt-recovery');
    const latest = fresh('receipt-recovery');
    for (const value of [first, latest]) {
      value.authority.readAuthority.context = readContext;
      value.authority.target.currentVersion = 2147483647;
      value.authority.target.lifecycle = 'archived';
    }
    state.context.mockResolvedValue(readContext);
    respond(first, latest);
    const result = await GET(request(query('receipt-recovery')));
    expect(result.status).toBe(200);
    const value = await result.json();
    expect(value.baseline).toBeNull();
    expect(value.authority.capabilities[0].actions).toEqual(['receipt:read']);
    expect(value.authority.capabilities[0]).not.toHaveProperty('baseVersion');
  });
  it.each([
    ['APP_ENV', 'production'],
    ['BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false'],
    ['BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED', 'false'],
    ['BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS', ''],
    [
      'BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS',
      organizationId + ',' + organizationId,
    ],
  ])('keeps %s disabled configuration unavailable', async (key, value) => {
    vi.stubEnv(key, value);
    expect((await GET(request())).status).toBe(503);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('denies a tenant missing from the write allowlist', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS', branchId);
    expect((await GET(request())).status).toBe(403);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it('denies unverified, cookie-only and foreign-origin requests', async () => {
    expect((await GET(request(query(), {}, false))).status).toBe(401);
    expect(
      (
        await GET(
          request(query(), { origin: 'https://elsewhere.example.invalid' }),
        )
      ).status,
    ).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('does not infer command rights from a read grant or branch-only manage', async () => {
    for (const grants of [
      [context.grants[0]],
      [
        context.grants[0],
        { permission: 'lead.manage', scope: { kind: 'branch', branchId } },
      ],
    ]) {
      state.context.mockResolvedValue({ ...structuredClone(context), grants });
      expect((await GET(request())).status).toBe(403);
    }
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it.each([
    { ...query(), purpose: 'commit' },
    { ...query(), original: '{}' },
    { ...query(), leadId: 'not-a-uuid' },
  ])('rejects additional command data or malformed query %#', async (input) => {
    expect((await GET(request(input))).status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('rejects duplicate query identity', async () => {
    const url = request().url + '&leadId=' + branchId;
    expect(
      (
        await GET(
          new Request(url, {
            headers: { authorization: 'Bearer unsigned.fixture.signature' },
          }),
        )
      ).status,
    ).toBe(400);
  });
});

describe('complete fresh issuance recheck', () => {
  it.each([
    [
      'write generation',
      (value: ReturnType<typeof fresh>) => {
        value.authority.editEnrollment.generation = branchId;
      },
    ],
    [
      'write deadline',
      (value: ReturnType<typeof fresh>) => {
        value.authority.editEnrollment.reviewedUntil =
          '2026-12-25T14:00:00.000Z';
      },
    ],
    [
      'authority fingerprint',
      (value: ReturnType<typeof fresh>) => {
        value.authority.fingerprint = 'd'.repeat(64);
      },
    ],
    [
      'authorization epoch',
      (value: ReturnType<typeof fresh>) => {
        value.authority.readAuthority.epochs.authorization = 'd'.repeat(64);
      },
    ],
    [
      'raw baseline at same version',
      (value: ReturnType<typeof fresh>) => {
        value.baseline!.fields.notes += ' changed';
      },
    ],
    [
      'target branch',
      (value: ReturnType<typeof fresh>) => {
        value.authority.target.branchId = branchId;
        value.authority.capabilities[0]!.scope.branchId = branchId;
      },
    ],
    [
      'target version',
      (value: ReturnType<typeof fresh>) => {
        value.authority.target.currentVersion = 8;
        value.baseline!.baseVersion = 8;
        const capability = value.authority.capabilities[0];
        if (!capability || !('baseVersion' in capability))
          throw new Error('Expected command fixture');
        capability.baseVersion = 8;
      },
    ],
    [
      'lifecycle',
      (value: ReturnType<typeof fresh>) => {
        value.authority.target.lifecycle = 'lost';
      },
    ],
  ])(
    'rejects changed %s without extending the original observation',
    async (_name, change) => {
      const latest = fresh();
      change(latest);
      respond(response(), latest);
      expect((await GET(request())).status).toBe(409);
      expect(state.rpc).toHaveBeenCalledTimes(2);
    },
  );
  it('rejects a final observation at the original expiry even when the latest deadline is later', async () => {
    const latest = fresh();
    latest.authority.observedAt = latest.authority.readAuthority.observedAt =
      '2026-12-25T12:05:00.000Z';
    latest.authority.expiresAt = '2026-12-25T12:10:00.000Z';
    latest.authority.readAuthority.expiresAt = '2026-12-25T12:20:00.000Z';
    respond(response(), latest);
    expect((await GET(request())).status).toBe(409);
  });
  it('rejects a server observation moving backwards', async () => {
    const latest = fresh();
    latest.authority.observedAt = latest.authority.readAuthority.observedAt =
      '2026-12-25T11:59:59.000Z';
    latest.authority.expiresAt = '2026-12-25T12:04:59.000Z';
    respond(response(), latest);
    expect((await GET(request())).status).toBe(409);
  });
  it.each([
    ['42501', 403],
    ['40001', 409],
    ['54000', 413],
    ['22023', 422],
    ['PGRST301', 401],
    ['XX000', 503],
  ])(
    'preserves fresh RPC failure %s as unavailable, never dispatching',
    async (code, status) => {
      state.rpc.mockReset().mockResolvedValue({ data: null, error: { code } });
      expect((await GET(request())).status).toBe(status);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects a whole-response overflow before schema parsing', async () => {
    respond({ extra: 'x'.repeat(262145) });
    expect((await GET(request())).status).toBe(413);
  });
  it('holds malformed or foreign target output without issuing a capability', async () => {
    const invalid = response();
    invalid.authority.target.leadId = branchId;
    respond(invalid);
    expect((await GET(request())).status).toBe(503);
  });
});
