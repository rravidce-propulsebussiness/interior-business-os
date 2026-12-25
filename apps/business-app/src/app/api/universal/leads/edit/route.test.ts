import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES } from '@business-os/core/universal-lead-edit';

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
import { POST as commit } from './commit/route';
import { POST as lookup } from './receipt/route';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const leadId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const otherId = '55555555-5555-4555-8555-555555555555';
const origin = 'https://staging.example.invalid';
const token = 'unsigned.fixture.signature';
const context = {
  userId,
  organizationId,
  membershipId: '66666666-6666-4666-8666-666666666666',
  membershipStatus: 'active',
  roles: [],
  grants: ['lead.view', 'lead.manage'].map((permission) => ({
    permission,
    scope: { kind: 'organization' },
  })),
  entitlements: ['crm'],
  industryKeys: [],
};
const values = {
  leadId,
  baseVersion: 7,
  fields: {
    name: '  Exact original  ',
    phone: '+91 90000 00000',
    location: '  Chennai  ',
    notes: 'Line one\n保留🙂\n  Last line  ',
  },
};
function envelope() {
  return {
    version: 1,
    original: {
      scope: { userId, organizationId },
      id: submissionId,
      operation: 'lead_edit',
      body: JSON.stringify(values, null, 2),
    },
  };
}
function accepted() {
  return {
    version: 1,
    outcome: 'confirmed',
    original: envelope().original,
    receipt: {
      operation: 'lead_edit',
      submissionId,
      leadId,
      baseVersion: 7,
      committedVersion: 8,
    },
  };
}
function request(
  input: unknown = envelope(),
  headers: Record<string, string> = {},
  suffix = '',
) {
  return new Request(origin + '/api/universal/leads/edit/commit' + suffix, {
    method: 'POST',
    body: JSON.stringify(input),
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + token,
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
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED', 'true');
  vi.stubEnv(
    'BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS',
    organizationId,
  );
  state.verify.mockResolvedValue({
    client: { rpc: state.rpc },
    user: { id: userId },
  });
  state.context.mockResolvedValue(context);
  state.rpc.mockResolvedValue({ data: accepted(), error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe('staging lead edit fixed commit and read-only receipt routes', () => {
  it.each([
    ['APP_ENV', 'production'],
    ['APP_ENV', 'test'],
    ['BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false'],
    ['BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED', 'false'],
    ['BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS', ''],
    ['BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS', 'invalid'],
    [
      'BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS',
      organizationId + ',' + organizationId,
    ],
  ])(
    'fails closed on %s=%s before reading any business input',
    async (key, value) => {
      vi.stubEnv(key, value);
      const input = request();
      expect((await commit(input)).status).toBe(503);
      expect(input.bodyUsed).toBe(false);
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('requires both the generic tenant and write-specific allowlists', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS', otherId);
    expect((await commit(request())).status).toBe(403);
    expect(state.verify).not.toHaveBeenCalled();
    vi.stubEnv(
      'BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS',
      organizationId,
    );
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', otherId);
    expect((await commit(request())).status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('uses the verified bearer caller and exact SQL-owned original/receipt', async () => {
    const response = await commit(
      request(undefined, {
        origin,
        cookie: 'business-os-organization=' + otherId,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(accepted());
    expect(state.verify).toHaveBeenCalledExactlyOnceWith(token);
    expect(state.context).toHaveBeenCalledExactlyOnceWith(organizationId);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'universal_lead_edit_commit',
      {
        p_org: organizationId,
        p_submission: submissionId,
        p_original: envelope().original.body,
      },
    );
    expect(state.cookieUser).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('vary')).toBe('Authorization, Origin');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('uses only the read-only RPC for recovery and never retries absence', async () => {
    state.rpc.mockResolvedValue({ data: null, error: null });
    const response = await lookup(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      outcome: 'unknown',
      original: envelope().original,
      receipt: null,
    });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'universal_lead_edit_receipt_read',
      {
        p_org: organizationId,
        p_submission: submissionId,
        p_original: envelope().original.body,
      },
    );
  });

  it('recovers a confirmed receipt with current read authority even after write grant removal', async () => {
    state.context.mockResolvedValue({
      ...context,
      grants: context.grants.filter(
        (grant) => grant.permission === 'lead.view',
      ),
    });
    expect((await lookup(request())).status).toBe(200);
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect((await commit(request())).status).toBe(403);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...context, grants: [] },
    { ...context, entitlements: [] },
    { ...context, userId: otherId },
    { ...context, organizationId: otherId },
    { ...context, membershipStatus: 'revoked' },
    {
      ...context,
      grants: context.grants.map((grant) => ({
        ...grant,
        scope: { kind: 'branch', branchId: otherId },
      })),
    },
  ])(
    'does not invent edit authority from an organization context (%j)',
    async (changed) => {
      state.context.mockResolvedValue(changed);
      expect((await commit(request())).status).toBe(403);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('rejects a different originating actor before RPC', async () => {
    const input = envelope();
    input.original.scope.userId = otherId;
    expect((await commit(request(input))).status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('does not use a cookie session when a bearer is missing', async () => {
    const input = request();
    input.headers.delete('authorization');
    input.headers.set('cookie', 'session=fixture');
    expect((await commit(input)).status).toBe(401);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.cookieUser).not.toHaveBeenCalled();
  });

  it.each([
    { origin: 'https://attacker.example.invalid' },
    { origin: 'null' },
    { origin, 'sec-fetch-site': 'cross-site' },
  ])('rejects cross-origin callers (%j)', async (headers) => {
    expect((await commit(request(undefined, headers))).status).toBe(403);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it.each([
    { ...envelope(), mode: 'receipt' },
    {
      ...envelope(),
      original: { ...envelope().original, operation: 'lead_create' },
    },
    { ...envelope(), original: { ...envelope().original, body: '{' } },
    {
      ...envelope(),
      original: {
        ...envelope().original,
        body: JSON.stringify({
          ...values,
          fields: { ...values.fields, assigned_to: userId },
        }),
      },
    },
    {
      ...envelope(),
      original: {
        ...envelope().original,
        body: JSON.stringify({
          ...values,
          fields: { ...values.fields, notes: '\u0000' },
        }),
      },
    },
  ])(
    'rejects expanded or malformed originals before authentication (%j)',
    async (input) => {
      expect((await commit(request(input))).status).toBe(400);
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('rejects dispatch query switches and oversized request bodies', async () => {
    expect((await lookup(request(undefined, {}, '?mode=commit'))).status).toBe(
      400,
    );
    const oversized = new Request(origin + '/api/universal/leads/edit/commit', {
      method: 'POST',
      body: ' '.repeat(UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES + 1),
      headers: { 'content-type': 'application/json' },
    });
    expect((await commit(oversized)).status).toBe(413);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { saved: true },
    {
      ...accepted(),
      original: { ...envelope().original, body: JSON.stringify(values) },
    },
    {
      ...accepted(),
      original: {
        ...envelope().original,
        body: JSON.stringify({ fields: values.fields, baseVersion: 7, leadId }),
      },
    },
    {
      ...accepted(),
      original: {
        ...envelope().original,
        body: JSON.stringify({
          ...values,
          fields: { ...values.fields, name: values.fields.name.trim() },
        }),
      },
    },
    {
      ...accepted(),
      original: {
        ...envelope().original,
        scope: { userId: otherId, organizationId },
      },
    },
    { ...accepted(), receipt: { ...accepted().receipt, committedVersion: 9 } },
    { ...accepted(), receipt: { ...accepted().receipt, leadId: otherId } },
    {
      ...accepted(),
      receipt: { ...accepted().receipt, submissionId: otherId },
    },
  ])(
    'holds malformed or altered database confirmations without re-dispatch (%j)',
    async (data) => {
      state.rpc.mockResolvedValue({ data, error: null });
      expect((await commit(request())).status).toBe(503);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['42501', 403],
    ['PGRST301', 401],
    ['40001', 409],
    ['23505', 409],
    ['22023', 422],
    ['XX000', 503],
  ])(
    'does not replay or claim non-commit after RPC %s',
    async (code, status) => {
      state.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Private provider information' },
      });
      const response = await commit(request());
      expect(response.status).toBe(status);
      expect(await response.text()).not.toMatch(
        /provider|retry|notCommitted|uncommitted/,
      );
      expect(state.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it('holds a lost response on both fixed routes without fallback dispatch', async () => {
    state.rpc.mockRejectedValue(new Error('Response lost after commit'));
    expect((await commit(request())).status).toBe(503);
    expect((await lookup(request())).status).toBe(503);
    expect(state.rpc.mock.calls.map((call) => call[0])).toEqual([
      'universal_lead_edit_commit',
      'universal_lead_edit_receipt_read',
    ]);
  });
});
