import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import {
  projectGateAdmissionFixture,
  projectGateIds as ids,
  projectGateV2Fixture,
} from '../../../../../../../../packages/core/src/universal-project-gate-admission.test-support';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  cookieUser: vi.fn(),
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
import { POST as commit } from './commit/route';
import { POST as lookup } from './receipt/route';

const origin = 'https://staging.example.invalid';
function rawRequest(
  body: BodyInit,
  headers: Record<string, string> = {},
  suffix = '',
) {
  return new Request(
    origin + '/api/universal/project-gate/v2/commit' + suffix,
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
  body: unknown = projectGateV2Fixture(),
  headers: Record<string, string> = {},
  suffix = '',
) {
  return rawRequest(JSON.stringify(body), headers, suffix);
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
  state.rpc.mockResolvedValue({
    data: { id: ids.entry, action: 'gate_add' },
    error: null,
  });
});
afterEach(() => vi.unstubAllEnvs());

describe.each(['commit', 'receipt'] as const)(
  'fixed v2 %s boundary',
  (mode) => {
    const execute = mode === 'commit' ? commit : lookup;
    const purpose = mode === 'commit' ? 'command' : 'receipt-recovery';
    it('binds original raw strings and expected/origin correlation without a cookie fallback or retry', async () => {
      const input = projectGateV2Fixture(purpose);
      const result = await execute(request(input));
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({
        ...input,
        outcome: 'confirmed',
        receipt: {
          ok: true,
          operation: 'gate_add',
          projectId: ids.project,
          entryId: ids.entry,
          submissionId: ids.submission,
        },
      });
      expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
        mode === 'commit'
          ? 'universal_project_gate_commit_v2'
          : 'universal_project_gate_receipt_v2',
        {
          p_org: ids.organization,
          p_project: ids.project,
          p_kind: 'security_round',
          p_description: '  Door check  ',
          p_notes: 'Raw 保留\n  end  ',
          p_submission: ids.submission,
          p_origin: ids.incarnation,
          p_expected: input.expected,
        },
      );
      expect(state.verify).toHaveBeenCalledTimes(2);
      expect(state.cookieUser).not.toHaveBeenCalled();
      expect(result.headers.get('cache-control')).toContain('no-store');
    });
    it.each([
      ['42501', 403],
      ['PGRST301', 401],
      ['40001', 409],
      ['23505', 409],
      ['22023', 422],
      ['P0001', 422],
      ['54000', 413],
      ['55000', 503],
    ])(
      'holds uncertainty for RPC %s without another writer/lookup',
      async (code, status) => {
        state.rpc.mockResolvedValue({
          data: null,
          error: { code, message: 'private-provider-value' },
        });
        const result = await execute(request(projectGateV2Fixture(purpose)));
        expect(result.status).toBe(status);
        const body = await result.json();
        expect(Object.keys(body)).toEqual(['error']);
        expect(JSON.stringify(body)).not.toContain('private-provider-value');
        expect(state.rpc).toHaveBeenCalledTimes(1);
      },
    );
    it('does not expose a late receipt after provider or membership retirement', async () => {
      state.verify
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: ids.user },
        })
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: ids.other },
        });
      expect(
        (await execute(request(projectGateV2Fixture(purpose)))).status,
      ).toBe(401);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    });
    it('preserves the canonical receipt through cache invalidation failure', async () => {
      state.revalidate.mockImplementation(() => {
        throw new Error('cache unavailable');
      });
      const result = await execute(request(projectGateV2Fixture(purpose)));
      expect(result.status).toBe(200);
      expect((await result.json()).outcome).toBe('confirmed');
    });
  },
);
it('receipt absence remains unknown and never invokes commit', async () => {
  state.rpc.mockResolvedValue({ data: null, error: null });
  const input = projectGateV2Fixture('receipt-recovery');
  const result = await lookup(request(input));
  expect(await result.json()).toEqual({
    ...input,
    outcome: 'unknown',
    receipt: null,
  });
  expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
    'universal_project_gate_receipt_v2',
  ]);
});
it('does not accept null as a successful writer receipt', async () => {
  state.rpc.mockResolvedValue({ data: null, error: null });
  expect((await commit(request())).status).toBe(503);
});
it.each(['production', 'test', undefined])(
  'refuses APP_ENV=%s before consuming original',
  async (environment) => {
    vi.stubEnv('APP_ENV', environment);
    const input = request();
    expect((await commit(input)).status).toBe(503);
    expect(input.bodyUsed).toBe(false);
    expect(state.verify).not.toHaveBeenCalled();
  },
);
it.each([
  'BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED',
  'BUSINESS_OS_UNIVERSAL_STAGING_ENABLED',
])('requires %s', async (key) => {
  vi.stubEnv(key, 'false');
  expect((await commit(request())).status).toBe(503);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('requires a reviewed organization and exact provider actor', async () => {
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', ids.other);
  expect((await commit(request())).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
  vi.stubEnv(
    'BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS',
    ids.organization,
  );
  const input = projectGateV2Fixture();
  input.original.scope.userId = ids.other;
  expect((await commit(request(input))).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('requires bearer auth even with an organization cookie', async () => {
  const input = request();
  input.headers.delete('authorization');
  input.headers.set('cookie', 'business-os-organization=' + ids.organization);
  expect((await commit(input)).status).toBe(401);
  expect(state.cookieUser).not.toHaveBeenCalled();
});
it.each([
  { origin: 'https://other.example.invalid' },
  { origin: 'null' },
  { origin, 'sec-fetch-site': 'cross-site' },
])('preserves browser-origin checks', async (headers) => {
  expect((await commit(request(projectGateV2Fixture(), headers))).status).toBe(
    403,
  );
  expect(state.rpc).not.toHaveBeenCalled();
});
it('rejects wrong target incarnation and wrong purpose before dispatch', async () => {
  const input = projectGateV2Fixture();
  input.origin.projectIncarnation = ids.other;
  expect((await commit(request(input))).status).toBe(400);
  expect(
    (await commit(request(projectGateV2Fixture('receipt-recovery')))).status,
  ).toBe(400);
  expect((await lookup(request(projectGateV2Fixture()))).status).toBe(400);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('rejects extra query controls and malformed JSON', async () => {
  expect(
    (await commit(request(projectGateV2Fixture(), {}, '?lookup=false'))).status,
  ).toBe(400);
  expect((await commit(rawRequest('{'))).status).toBe(400);
  expect(state.rpc).not.toHaveBeenCalled();
});
it.each([
  ['text/plain', 'identity'],
  ['application/json', 'gzip'],
])('enforces unencoded JSON', async (contentType, encoding) => {
  expect(
    (
      await commit(
        request(projectGateV2Fixture(), {
          'content-type': contentType,
          'content-encoding': encoding,
        }),
      )
    ).status,
  ).toBe(415);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('bounds actual streamed request bytes before provider access', async () => {
  const payload = new TextEncoder().encode(' '.repeat(131073));
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(payload);
      controller.close();
    },
  });
  expect(
    (await commit(rawRequest(stream, { 'content-length': '1' }))).status,
  ).toBe(413);
  expect(state.verify).not.toHaveBeenCalled();
});
it('does not call the writer again after an ambiguous transport failure', async () => {
  state.rpc.mockRejectedValue(new Error('unavailable after commit'));
  expect((await commit(request())).status).toBe(503);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it('hides the response if membership changes after SQL, without inferring rollback', async () => {
  state.context
    .mockResolvedValueOnce(
      projectGateAdmissionFixture().authority.readAuthority.context,
    )
    .mockRejectedValueOnce(new DomainError('FORBIDDEN'));
  expect((await commit(request())).status).toBe(403);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
