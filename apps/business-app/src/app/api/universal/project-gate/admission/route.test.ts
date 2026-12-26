import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import {
  projectGateAdmissionFixture,
  projectGateIds as ids,
} from '../../../../../../../../packages/core/src/universal-project-gate-admission.test-support';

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

const origin = 'https://staging.example.invalid';
type Purpose = 'command' | 'receipt-recovery';
function response(purpose: Purpose = 'command', later = false) {
  const value = projectGateAdmissionFixture(purpose);
  if (later) {
    value.authority.observedAt = value.authority.readAuthority.observedAt =
      '2026-12-25T10:00:01.000Z';
    value.authority.expiresAt = value.authority.readAuthority.expiresAt =
      '2026-12-25T10:05:01.000Z';
  }
  return {
    version: value.version,
    scope: value.scope,
    purpose: value.purpose,
    authority: value.authority,
    snapshot: value.snapshot,
  };
}
function respond(
  first: unknown = response(),
  second: unknown = response('command', true),
) {
  state.rpc
    .mockReset()
    .mockResolvedValueOnce({ data: first, error: null })
    .mockResolvedValueOnce({ data: second, error: null });
}
function request(
  purpose: string = 'command',
  extra = '',
  headers: Record<string, string> = {},
) {
  return new Request(
    `${origin}/api/universal/project-gate/admission?organizationId=${ids.organization}&projectId=${ids.project}&requestId=${ids.request}&purpose=${purpose}${extra}`,
    {
      headers: {
        authorization: 'Bearer unsigned.fixture.signature',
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
  vi.stubEnv(
    'BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS',
    ids.organization,
  );
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED', 'true');
  state.verify.mockResolvedValue({
    client: { rpc: state.rpc },
    user: { id: ids.user },
  });
  state.context.mockResolvedValue(
    projectGateAdmissionFixture().authority.readAuthority.context,
  );
  respond();
});
afterEach(() => vi.unstubAllEnvs());

describe.each(['command', 'receipt-recovery'] as const)(
  '%s gate observation',
  (purpose) => {
    it('uses exact-project canonical RPC and two fresh provider/context observations without CRM', async () => {
      const first = response(purpose);
      respond(first, response(purpose, true));
      const result = await GET(request(purpose));
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ ...first, requestId: ids.request });
      expect(state.verify).toHaveBeenCalledTimes(2);
      expect(state.cookieUser).not.toHaveBeenCalled();
      expect(state.rpc.mock.calls).toEqual(
        Array.from({ length: 2 }, () => [
          'universal_project_gate_admission',
          {
            p_org: ids.organization,
            p_project: ids.project,
            p_purpose: purpose,
          },
        ]),
      );
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(result.headers.get('vary')).toBe('Authorization, Origin');
    });
    it('enforces missing/private disabled enrollment without issuing a proof', async () => {
      state.rpc
        .mockReset()
        .mockResolvedValue({ data: null, error: { code: '42501' } });
      expect((await GET(request(purpose))).status).toBe(403);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    });
    it('rejects provider account change after the first read', async () => {
      respond(response(purpose), response(purpose, true));
      state.verify
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: ids.user },
        })
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: ids.other },
        });
      expect((await GET(request(purpose))).status).toBe(401);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    });
    it('rejects revoked membership at the final provider boundary', async () => {
      respond(response(purpose), response(purpose, true));
      state.context
        .mockResolvedValueOnce(
          projectGateAdmissionFixture().authority.readAuthority.context,
        )
        .mockRejectedValueOnce(new DomainError('FORBIDDEN'));
      expect((await GET(request(purpose))).status).toBe(403);
    });
  },
);

it.each(['production', 'test', undefined])(
  'does not issue admission for APP_ENV=%s',
  async (environment) => {
    vi.stubEnv('APP_ENV', environment);
    expect((await GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  },
);
it.each([
  'BUSINESS_OS_UNIVERSAL_STAGING_ENABLED',
  'BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED',
])('requires explicit %s', async (key) => {
  vi.stubEnv(key, 'false');
  expect((await GET(request())).status).toBe(503);
  expect(state.rpc).not.toHaveBeenCalled();
});
it.each([undefined, '', 'invalid', ids.organization + ',' + ids.organization])(
  'requires reviewed valid staging organizations (%s)',
  async (configured) => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', configured);
    expect((await GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  },
);
it.each([
  ['other', '', {}],
  ['command', '&operation=gate_add', {}],
  ['command', '&projectId=' + ids.other, {}],
] as const)(
  'rejects unreviewed query shape',
  async (purpose, extra, headers) => {
    expect((await GET(request(purpose, extra, headers))).status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  },
);
it('requires bearer verification instead of a cookie session', async () => {
  const input = request();
  input.headers.delete('authorization');
  input.headers.set('cookie', 'business-os-organization=' + ids.organization);
  expect((await GET(input)).status).toBe(401);
  expect(state.verify).not.toHaveBeenCalled();
});
it.each([
  { origin: 'https://other.example.invalid' },
  { origin: 'null' },
  { origin, 'sec-fetch-site': 'cross-site' },
])('enforces the existing browser origin boundary', async (headers) => {
  expect((await GET(request('command', '', headers))).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('does not flatten branch roles while comparing canonical organization context', async () => {
  const first = response();
  const latest = response('command', true);
  const context = first.authority.readAuthority.context;
  context.roles.push({
    id: ids.other,
    name: 'Branch-assigned watchman',
    branchId: ids.other,
  });
  context.grants.push({
    permission: 'customer.view',
    scope: { kind: 'branch', branchId: ids.other },
  });
  latest.authority.readAuthority.context = structuredClone(context);
  state.context.mockResolvedValue(structuredClone(context));
  respond(first, latest);
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(
    (await result.json()).authority.readAuthority.context.grants[0].scope.kind,
  ).toBe('branch');
});
it.each(['fingerprint', 'target', 'context', 'snapshot', 'enrollment'])(
  'drops %s changes during the read',
  async (kind) => {
    const latest = response('command', true);
    if (kind === 'fingerprint') latest.authority.fingerprint = 'f'.repeat(64);
    if (kind === 'target')
      latest.authority.target.projectIncarnation =
        latest.authority.readAuthority.target.projectIncarnation =
        latest.snapshot.cursor.generation =
          ids.other;
    if (kind === 'context')
      latest.authority.readAuthority.context.industryKeys.push('changed');
    if (kind === 'snapshot') latest.snapshot.records[0].name = 'Renamed site';
    if (kind === 'enrollment')
      latest.authority.readAuthority.enrollment.generation =
        latest.authority.readAuthority.epochs.staging = ids.other;
    respond(response(), latest);
    expect((await GET(request())).status).toBe(409);
  },
);
it.each(['earlier-observation', 'original-expired', 'shorter-deadline'])(
  'never extends/reuses an invalid original deadline: %s',
  async (kind) => {
    const latest = response('command', true);
    if (kind === 'earlier-observation') {
      latest.authority.observedAt = latest.authority.readAuthority.observedAt =
        '2026-12-25T09:59:59.000Z';
      latest.authority.expiresAt = latest.authority.readAuthority.expiresAt =
        '2026-12-25T10:04:59.000Z';
    } else if (kind === 'original-expired') {
      latest.authority.observedAt = latest.authority.readAuthority.observedAt =
        '2026-12-25T10:05:00.000Z';
      latest.authority.expiresAt = latest.authority.readAuthority.expiresAt =
        '2026-12-25T10:10:00.000Z';
    } else
      latest.authority.expiresAt = latest.authority.readAuthority.expiresAt =
        '2026-12-25T10:04:59.000Z';
    respond(response(), latest);
    expect((await GET(request())).status).toBe(409);
  },
);
it.each([
  ['42501', 403],
  ['PGRST301', 401],
  ['40001', 409],
  ['54000', 413],
  ['22023', 422],
  ['55000', 503],
])('sanitizes RPC %s', async (code, status) => {
  state.rpc.mockReset().mockResolvedValue({
    data: null,
    error: { code, message: 'provider-private-detail' },
  });
  const result = await GET(request());
  expect(result.status).toBe(status);
  expect(await result.text()).not.toContain('provider-private-detail');
});
it('fails closed on malformed or oversized server projections', async () => {
  respond({ unexpected: true });
  expect((await GET(request())).status).toBe(503);
  respond({ oversized: 'x'.repeat(262145) });
  expect((await GET(request())).status).toBe(413);
});
