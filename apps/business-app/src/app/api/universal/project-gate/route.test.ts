import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROJECT_GATE_ORIGINAL_MAX_UNITS,
  PROJECT_GATE_REQUEST_MAX_BYTES,
  PROJECT_GATE_RESPONSE_MAX_BYTES,
  type ProjectGateCommandOriginal,
} from '@business-os/core/project-gate';
import { DomainError } from '@business-os/shared';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  cookieUser: vi.fn(),
  cookieServices: vi.fn(),
  cookieOrganization: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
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
vi.mock('@business-os/auth/server', () => ({
  serverServices: state.cookieServices,
  activeOrganization: state.cookieOrganization,
}));

import { POST as commit } from './commit/route';
import { POST as lookup } from './receipt/route';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherOrg = '33333333-3333-4333-8333-333333333333';
const projectId = '44444444-4444-4444-8444-444444444444';
const entryId = '55555555-5555-4555-8555-555555555555';
const otherUser = '66666666-6666-4666-8666-666666666666';
const submissionId = '77777777-7777-4777-8777-777777777777';
const origin = 'https://staging.example.invalid';
const token = 'unsigned.fixture.signature';
const values = {
  kind: 'labour',
  description: '  Four workers entered the site  ',
  notes: '  Keep the original note\n保留  ',
};
const context = {
  userId,
  organizationId,
  membershipId: '88888888-8888-4888-8888-888888888888',
  membershipStatus: 'active',
  roles: [],
  grants: [],
  entitlements: ['projects'],
  industryKeys: [],
};
const accepted = { id: entryId, action: 'gate_add' };
const confirmed = {
  ok: true,
  operation: 'gate_add',
  projectId,
  entryId,
  submissionId,
};
function command(patch: Record<string, unknown> = {}) {
  return {
    operation: 'gate_add',
    projectId,
    target: {},
    values: { ...values },
    ...patch,
  };
}
function envelope(patch: Partial<ProjectGateCommandOriginal> = {}) {
  return {
    version: 1 as const,
    original: {
      scope: { userId, organizationId },
      id: submissionId,
      operation: 'gate_add' as const,
      body: JSON.stringify(command()),
      ...patch,
    },
  };
}
function rawRequest(
  body: BodyInit,
  headers: Record<string, string> = {},
  suffix = '',
) {
  return new Request(`${origin}/api/universal/project-gate/commit${suffix}`, {
    method: 'POST',
    body,
    duplex: 'half',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...headers,
    },
  } as RequestInit);
}
function request(
  body: unknown = envelope(),
  headers: Record<string, string> = {},
  suffix = '',
) {
  return rawRequest(JSON.stringify(body), headers, suffix);
}
const rpcArgs = {
  p_org: organizationId,
  p_project: projectId,
  p_kind: values.kind,
  p_description: values.description,
  p_notes: values.notes,
  p_submission: submissionId,
};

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
  state.context.mockResolvedValue(context);
  state.rpc.mockResolvedValue({ data: accepted, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe('fixed staging canonical gate delivery', () => {
  it.each(['production', 'test', undefined])(
    'fails closed in APP_ENV=%s before reading the original or authenticating',
    async (environment) => {
      vi.stubEnv('APP_ENV', environment);
      const input = request();
      expect((await commit(input)).status).toBe(503);
      expect(input.bodyUsed).toBe(false);
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('requires the explicit staging feature gate', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false');
    expect((await commit(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'invalid', organizationId + ',' + organizationId])(
    'requires an explicit valid staging tenant allowlist (%s)',
    async (allowlist) => {
      vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', allowlist);
      expect((await commit(request())).status).toBe(503);
      expect(state.context).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('denies a tenant outside the allowlist before context and command RPCs', async () => {
    const response = await commit(
      request(envelope({ scope: { userId, organizationId: otherOrg } })),
    );
    expect(response.status).toBe(403);
    expect(state.context).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('never substitutes a cookie session for a bearer token', async () => {
    const input = request();
    input.headers.delete('authorization');
    input.headers.set('cookie', 'business-os-organization=' + organizationId);
    expect((await commit(input)).status).toBe(401);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.cookieUser).not.toHaveBeenCalled();
    expect(state.cookieServices).not.toHaveBeenCalled();
    expect(state.cookieOrganization).not.toHaveBeenCalled();
  });

  it.each([
    { origin: 'https://attacker.example.invalid' },
    { origin: 'null' },
    { origin, 'sec-fetch-site': 'cross-site' },
  ])(
    'preserves the canonical browser origin boundary (%j)',
    async (headers) => {
      expect((await commit(request(envelope(), headers))).status).toBe(403);
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('binds one unchanged original and canonical receipt to the provider-verified caller', async () => {
    const input = envelope();
    const response = await commit(
      request(input, {
        origin,
        cookie: 'business-os-organization=' + otherOrg,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      outcome: 'confirmed',
      original: input.original,
      receipt: confirmed,
    });
    expect(state.verify).toHaveBeenCalledExactlyOnceWith(token);
    expect(state.context).toHaveBeenCalledExactlyOnceWith(organizationId);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_commit',
      rpcArgs,
    );
    expect(state.cookieServices).not.toHaveBeenCalled();
    expect(state.cookieOrganization).not.toHaveBeenCalled();
    expect(state.cookieUser).not.toHaveBeenCalled();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('vary')).toBe('Authorization, Origin');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('keeps concurrent accounts and organizations bound to their own fresh clients', async () => {
    const secondRpc = vi
      .fn()
      .mockResolvedValue({ data: accepted, error: null });
    vi.stubEnv(
      'BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS',
      organizationId + ',' + otherOrg,
    );
    state.verify.mockImplementation(async (accessToken: string) =>
      accessToken === token
        ? { client: { rpc: state.rpc }, user: { id: userId } }
        : { client: { rpc: secondRpc }, user: { id: otherUser } },
    );
    state.context.mockImplementation(async (org: string) =>
      org === organizationId
        ? context
        : { ...context, userId: otherUser, organizationId: otherOrg },
    );
    const [first, second] = await Promise.all([
      commit(request()),
      commit(
        request(
          envelope({ scope: { userId: otherUser, organizationId: otherOrg } }),
          { authorization: 'Bearer second.fixture.signature' },
        ),
      ),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await first.json()).original.scope).toEqual({
      userId,
      organizationId,
    });
    expect((await second.json()).original.scope).toEqual({
      userId: otherUser,
      organizationId: otherOrg,
    });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_commit',
      rpcArgs,
    );
    expect(secondRpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_commit',
      { ...rpcArgs, p_org: otherOrg },
    );
  });

  it('rejects a forged originating user before membership or command reads', async () => {
    expect(
      (
        await commit(
          request(envelope({ scope: { userId: otherUser, organizationId } })),
        )
      ).status,
    ).toBe(403);
    expect(state.context).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...context, userId: otherUser },
    { ...context, organizationId: otherOrg },
    { ...context, membershipStatus: 'revoked' },
  ])(
    'rechecks current canonical membership for every delivery (%j)',
    async (current) => {
      state.context.mockResolvedValue(current);
      expect((await commit(request())).status).toBe(403);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['UNAUTHENTICATED', 401],
    ['INTERNAL_ERROR', 503],
  ] as const)(
    'distinguishes provider failure %s without exposing its detail',
    async (code, status) => {
      state.verify.mockRejectedValue(new DomainError(code));
      const response = await commit(request());
      expect(response.status).toBe(status);
      expect(state.rpc).not.toHaveBeenCalled();
      expect(await response.text()).not.toContain(token);
    },
  );

  it('recovers only through the fixed read RPC when an exact receipt is present', async () => {
    const input = envelope();
    const response = await lookup(request(input));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      outcome: 'confirmed',
      original: input.original,
      receipt: confirmed,
    });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_receipt_read',
      rpcArgs,
    );
  });

  it('leaves an absent or still-in-flight receipt unknown without calling a writer', async () => {
    state.rpc.mockResolvedValue({ data: null, error: null });
    const input = envelope();
    const response = await lookup(request(input));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      outcome: 'unknown',
      original: input.original,
      receipt: null,
    });
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_receipt_read',
      rpcArgs,
    );
    expect(state.revalidate).not.toHaveBeenCalled();
  });

  it('lets canonical current read authority recover an original after write permission changes', async () => {
    state.context.mockResolvedValue({ ...context, grants: [] });
    const response = await lookup(request());
    expect(response.status).toBe(200);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_receipt_read',
      rpcArgs,
    );
  });

  it('never retries after a possibly committed transport failure and uses only read lookup for recovery', async () => {
    state.rpc.mockRejectedValueOnce(new Error('private upstream detail'));
    const response = await commit(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('private upstream detail');
    expect(state.rpc).toHaveBeenCalledTimes(1);
    state.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await (await lookup(request())).json()).outcome).toBe('unknown');
    expect((await (await lookup(request())).json()).outcome).toBe('confirmed');
    expect(state.rpc.mock.calls.map(([method]) => method)).toEqual([
      'project_site_gate_commit',
      'project_site_gate_receipt_read',
      'project_site_gate_receipt_read',
    ]);
  });

  it.each([
    ['42501', 403],
    ['PGRST301', 401],
    ['40001', 409],
    ['23505', 409],
    ['22023', 422],
    ['P0001', 422],
    ['XX000', 503],
  ])(
    'returns safe status for canonical failure %s without asserting non-commit',
    async (code, status) => {
      state.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'private database detail' },
      });
      const response = await commit(request());
      expect(response.status).toBe(status);
      const body = await response.text();
      expect(body).not.toContain('private database detail');
      expect(body).not.toContain('confirmed');
      expect(body).not.toContain('uncommitted');
      expect(state.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    null,
    {},
    { id: 'invalid', action: 'gate_add' },
    { id: entryId, action: 'other' },
    { ...accepted, extra: true },
  ])(
    'cannot acknowledge a commit without the exact canonical receipt shape (%j)',
    async (data) => {
      state.rpc.mockResolvedValue({ data, error: null });
      const response = await commit(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'UNAVAILABLE' });
    },
  );

  it('retains the accepted receipt even if later cache invalidation fails', async () => {
    state.revalidate.mockImplementation(() => {
      throw new Error('cache unavailable');
    });
    const response = await commit(request());
    expect(response.status).toBe(200);
    expect((await response.json()).receipt).toEqual(confirmed);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
});

describe('bounded immutable gate wire format', () => {
  it('accepts a chunked Unicode original without requiring Content-Length', async () => {
    const body = envelope({
      body: JSON.stringify(
        command({ values: { ...values, description: '  📦📦📦  ' } }),
      ),
    });
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 7)
          controller.enqueue(bytes.slice(index, index + 7));
        controller.close();
      },
    });
    const response = await commit(rawRequest(stream));
    expect(response.status).toBe(200);
    expect((await response.json()).original).toEqual(body.original);
    expect(state.rpc.mock.calls[0]?.[1].p_description).toBe('  📦📦📦  ');
  });

  it('checks actual streamed bytes and cancels an oversized body despite a small declared length', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(PROJECT_GATE_REQUEST_MAX_BYTES + 1));
      },
      cancel() {
        cancelled = true;
      },
    });
    expect(
      (await commit(rawRequest(stream, { 'content-length': '10' }))).status,
    ).toBe(413);
    expect(cancelled).toBe(true);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('rejects an inaccurate byte length before authentication', async () => {
    const body = JSON.stringify(
      envelope({
        body: JSON.stringify(command({ values: { ...values, notes: '保留' } })),
      }),
    );
    expect(
      (
        await commit(
          rawRequest(body, { 'content-length': String(body.length) }),
        )
      ).status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it.each([
    'bad',
    '-1',
    String(PROJECT_GATE_REQUEST_MAX_BYTES + 1),
    '99999999999999999999999',
  ])('refuses invalid or oversized Content-Length %s', async (length) => {
    const response = await commit(
      request(envelope(), { 'content-length': length }),
    );
    expect([400, 413]).toContain(response.status);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it.each([
    { 'content-type': 'text/plain' },
    { 'content-encoding': 'gzip' },
    { 'content-encoding': 'br' },
  ])(
    'refuses a wire encoding that would bypass the byte bound (%j)',
    async (headers) => {
      expect((await commit(request(envelope(), headers))).status).toBe(415);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );

  it('rejects malformed UTF-8 rather than replacing original characters', async () => {
    expect(
      (await commit(rawRequest(new Uint8Array([0xc0, 0xaf])))).status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it('preserves the longest permitted serialized original and bounds its response', async () => {
    const initial = envelope().original.body;
    const body =
      initial + ' '.repeat(PROJECT_GATE_ORIGINAL_MAX_UNITS - initial.length);
    const input = envelope({ body });
    const response = await commit(request(input));
    expect(response.status).toBe(200);
    const raw = await response.text();
    expect(new TextEncoder().encode(raw).byteLength).toBeLessThanOrEqual(
      PROJECT_GATE_RESPONSE_MAX_BYTES,
    );
    expect(JSON.parse(raw).original.body).toBe(body);
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_commit',
      rpcArgs,
    );
  });

  it('rejects an oversized serialized original even when its outer request fits', async () => {
    expect(
      (
        await commit(
          request(
            envelope({ body: ' '.repeat(PROJECT_GATE_ORIGINAL_MAX_UNITS + 1) }),
          ),
        )
      ).status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it.each([
    { ...envelope(), lookup: false },
    { ...envelope(), version: 2 },
    {
      ...envelope(),
      original: { ...envelope().original, operation: 'cmd_create_lead' },
    },
    {
      ...envelope(),
      original: { ...envelope().original, rpc: 'arbitrary_writer' },
    },
    {
      ...envelope(),
      original: {
        ...envelope().original,
        scope: { userId, organizationId, role: 'owner' },
      },
    },
  ])(
    'rejects extra authority, operation or dispatch fields (%j)',
    async (body) => {
      expect((await lookup(request(body))).status).toBe(400);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );

  it('does not accept a query parameter that could redirect receipt recovery', async () => {
    expect((await lookup(request(envelope(), {}, '?mode=commit'))).status).toBe(
      400,
    );
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it.each([
    '{',
    JSON.stringify(command({ operation: 'other' })),
    JSON.stringify(command({ projectId: 'invalid' })),
    JSON.stringify(command({ target: { revision: 1 } })),
    JSON.stringify(command({ values: { ...values, kind: 'other' } })),
    JSON.stringify(command({ values: { ...values, description: ' a ' } })),
    JSON.stringify(command({ values: { ...values, notes: '\u0000' } })),
    JSON.stringify(command({ values: { ...values, notes: '\ud800' } })),
  ])(
    'reuses canonical original validation before dispatch (%s)',
    async (body) => {
      expect((await commit(request(envelope({ body })))).status).toBe(400);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );
});
