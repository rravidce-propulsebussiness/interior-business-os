import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import {
  projectGateAdmissionFixture,
  projectGateIds as ids,
} from '../../../../../../../../packages/core/src/universal-project-gate-admission.test-support';
const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  rpc: vi.fn(),
  cookie: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createVerifiedBearerDatabase: state.verify,
}));
vi.mock('@business-os/database/repository', () => ({
  createRepository: () => ({
    user: state.cookie,
    context: state.context,
    platformContext: vi.fn(),
    hasEntitlement: vi.fn(),
  }),
}));
import { GET } from './route';
const origin = 'https://staging.example.invalid';
const response = () => ({
  version: 1,
  scope: { userId: ids.user, organizationId: ids.organization },
  projects: [{ id: ids.project, name: '  Assigned site  ', code: 'G-1' }],
  limit: 50,
  complete: false,
});
const request = (extra = '', headers: Record<string, string> = {}) =>
  new Request(
    `${origin}/api/universal/project-gate/projects?organizationId=${ids.organization}&requestId=${ids.request}${extra}`,
    {
      headers: {
        authorization: 'Bearer fixture.unsigned.signature',
        ...headers,
      },
    },
  );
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
  state.rpc.mockResolvedValue({ data: response(), error: null });
});
afterEach(() => vi.unstubAllEnvs());
it('returns bounded non-authoritative site choices without CRM or broad project grants', async () => {
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    ...response(),
    requestId: ids.request,
  });
  expect(state.rpc.mock.calls).toEqual(
    Array.from({ length: 2 }, () => [
      'universal_project_gate_projects',
      { p_org: ids.organization },
    ]),
  );
  expect(state.verify).toHaveBeenCalledTimes(2);
  expect(state.cookie).not.toHaveBeenCalled();
  expect(result.headers.get('cache-control')).toContain('no-store');
  expect(result.headers.get('vary')).toBe('Authorization, Origin');
});
it('returns empty choices without inventing a complete directory', async () => {
  state.rpc.mockResolvedValue({
    data: { ...response(), projects: [] },
    error: null,
  });
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    projects: [],
    complete: false,
    limit: 50,
  });
});
it.each([
  ['APP_ENV', 'production'],
  ['BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false'],
  ['BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED', undefined],
  ['BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', ''],
])('requires explicit %s configuration', async (key, value) => {
  vi.stubEnv(key, value);
  expect((await GET(request())).status).toBe(503);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('requires the reviewed organization and bearer actor', async () => {
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', ids.other);
  expect((await GET(request())).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('does not use cookies as credentials', async () => {
  const input = request();
  input.headers.delete('authorization');
  input.headers.set('cookie', 'business-os-organization=' + ids.organization);
  expect((await GET(input)).status).toBe(401);
  expect(state.cookie).not.toHaveBeenCalled();
});
it.each([
  '&limit=100',
  '&projectId=' + ids.project,
  '&organizationId=' + ids.organization,
  '&requestId=bad',
])('rejects extra or ambiguous query %s', async (extra) => {
  expect((await GET(request(extra))).status).toBe(400);
  expect(state.rpc).not.toHaveBeenCalled();
});
it.each([
  { origin: 'https://other.example.invalid' },
  { origin: 'null' },
  { origin, 'sec-fetch-site': 'cross-site' },
])('preserves browser origin checks', async (headers) => {
  expect((await GET(request('', headers))).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
});
it.each([
  ['removed choice', { projects: [] }],
  [
    'changed name',
    { projects: [{ ...response().projects[0], name: 'Changed' }] },
  ],
  ['changed actor', { scope: { ...response().scope, userId: ids.other } }],
])('hides first observations after %s', async (_label, patch) => {
  state.rpc
    .mockReset()
    .mockResolvedValueOnce({ data: response(), error: null })
    .mockResolvedValueOnce({ data: { ...response(), ...patch }, error: null });
  expect((await GET(request())).status).toBe(
    _label === 'changed actor' ? 503 : 409,
  );
});
it('rejects provider retirement before the final list read', async () => {
  state.verify
    .mockResolvedValueOnce({
      client: { rpc: state.rpc },
      user: { id: ids.user },
    })
    .mockResolvedValueOnce({
      client: { rpc: state.rpc },
      user: { id: ids.other },
    });
  expect((await GET(request())).status).toBe(401);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it('rejects current membership revocation', async () => {
  state.context
    .mockResolvedValueOnce(
      projectGateAdmissionFixture().authority.readAuthority.context,
    )
    .mockRejectedValueOnce(new DomainError('FORBIDDEN'));
  expect((await GET(request())).status).toBe(403);
});
it('preserves branch distinctions in context rechecks', async () => {
  const context = projectGateAdmissionFixture().authority.readAuthority.context;
  const first = {
    ...context,
    grants: [
      {
        permission: 'project.manage',
        scope: { kind: 'branch', branchId: ids.other },
      },
    ],
  };
  state.context.mockResolvedValueOnce(first).mockResolvedValueOnce({
    ...first,
    grants: [{ permission: 'project.manage', scope: { kind: 'organization' } }],
  });
  expect((await GET(request())).status).toBe(409);
});
it('rejects a feature gate retired during a read', async () => {
  state.rpc.mockImplementation(async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED', 'false');
    return { data: response(), error: null };
  });
  expect((await GET(request())).status).toBe(503);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it.each([
  { complete: true },
  { limit: 51 },
  { authority: {} },
  { projects: [response().projects[0], response().projects[0]] },
  { projects: [{ ...response().projects[0], privateNotes: 'forbidden' }] },
  { projects: Array.from({ length: 51 }, () => response().projects[0]) },
])('rejects malformed or widened responses', async (patch) => {
  state.rpc.mockResolvedValue({
    data: { ...response(), ...patch },
    error: null,
  });
  expect((await GET(request())).status).toBe(503);
});
it('bounds encoded response bytes', async () => {
  state.rpc.mockResolvedValue({
    data: {
      ...response(),
      projects: [{ ...response().projects[0], name: 'x'.repeat(262145) }],
    },
    error: null,
  });
  expect((await GET(request())).status).toBe(413);
});
it.each([
  ['42501', 403],
  ['PGRST301', 401],
  ['54000', 413],
  ['40001', 409],
  ['XX000', 503],
] as const)('sanitizes SQL %s', async (code, status) => {
  state.rpc.mockResolvedValue({
    data: null,
    error: { code, message: 'private metadata' },
  });
  const result = await GET(request());
  expect(result.status).toBe(status);
  expect(await result.text()).not.toContain('private metadata');
});
