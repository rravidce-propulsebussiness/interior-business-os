import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import { parseUniversalSiteReportBody } from '@business-os/core/universal-project-site-report';
import {
  projectSiteReportAdmissionFixture,
  projectSiteReportIds as ids,
  projectSiteReportV2Fixture,
} from '../../../../../../../../packages/core/src/universal-project-site-report-admission.test-support';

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
    origin + '/api/universal/project-site-report/v2/commit' + suffix,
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
  body: unknown = projectSiteReportV2Fixture(),
  headers: Record<string, string> = {},
  suffix = '',
) {
  return rawRequest(JSON.stringify(body), headers, suffix);
}
function accepted(input = projectSiteReportV2Fixture()) {
  const command = parseUniversalSiteReportBody(input.original.body);
  return {
    organization_id: input.original.scope.organizationId,
    project_id: command.projectId,
    submission_id: input.original.id,
    report_id: ids.entry,
    target: command.target,
    values: command.values,
  };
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
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_SITE_REPORT_ENABLED', 'true');
  vi.stubEnv(
    'BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS',
    ids.organization,
  );
  state.verify.mockResolvedValue({
    client: { rpc: state.rpc },
    user: { id: ids.user },
  });
  state.context.mockResolvedValue(
    projectSiteReportAdmissionFixture().authority.readAuthority.context,
  );
  state.rpc.mockResolvedValue({
    data: accepted(),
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
      const input = projectSiteReportV2Fixture(purpose);
      const result = await execute(request(input));
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({
        ...input,
        outcome: 'confirmed',
        receipt: {
          ...parseUniversalSiteReportBody(input.original.body),
          ok: true,
          reportId: ids.entry,
          submissionId: ids.submission,
        },
      });
      expect(state.rpc).toHaveBeenCalledExactlyOnceWith(
        mode === 'commit'
          ? 'universal_project_site_report_commit_v2'
          : 'universal_project_site_report_receipt_v2',
        {
          p_org: ids.organization,
          p_project: ids.project,
          p_target: parseUniversalSiteReportBody(input.original.body).target,
          p_values: parseUniversalSiteReportBody(input.original.body).values,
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
      ['08006', 503],
    ])(
      'holds uncertainty for RPC %s without another writer/lookup',
      async (code, status) => {
        state.rpc.mockResolvedValue({
          data: null,
          error: { code, message: 'private-provider-value' },
        });
        const result = await execute(
          request(projectSiteReportV2Fixture(purpose)),
        );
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
        (await execute(request(projectSiteReportV2Fixture(purpose)))).status,
      ).toBe(401);
      expect(state.rpc).toHaveBeenCalledTimes(1);
    });
    it('preserves the canonical receipt through cache invalidation failure', async () => {
      state.revalidate.mockImplementation(() => {
        throw new Error('cache unavailable');
      });
      const result = await execute(
        request(projectSiteReportV2Fixture(purpose)),
      );
      expect(result.status).toBe(200);
      expect((await result.json()).outcome).toBe('confirmed');
    });
  },
);
it('receipt absence remains unknown and never invokes commit', async () => {
  state.rpc.mockResolvedValue({ data: null, error: null });
  const input = projectSiteReportV2Fixture('receipt-recovery');
  const result = await lookup(request(input));
  expect(await result.json()).toEqual({
    ...input,
    outcome: 'unknown',
    receipt: null,
  });
  expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
    'universal_project_site_report_receipt_v2',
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
  'BUSINESS_OS_UNIVERSAL_SITE_REPORT_ENABLED',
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
  const input = projectSiteReportV2Fixture();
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
  expect(
    (await commit(request(projectSiteReportV2Fixture(), headers))).status,
  ).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('rejects wrong target incarnation and wrong purpose before dispatch', async () => {
  const input = projectSiteReportV2Fixture();
  input.origin.projectIncarnation = ids.other;
  expect((await commit(request(input))).status).toBe(400);
  expect(
    (await commit(request(projectSiteReportV2Fixture('receipt-recovery'))))
      .status,
  ).toBe(400);
  expect((await lookup(request(projectSiteReportV2Fixture()))).status).toBe(
    400,
  );
  expect(state.rpc).not.toHaveBeenCalled();
});
it('rejects extra query controls and malformed JSON', async () => {
  expect(
    (await commit(request(projectSiteReportV2Fixture(), {}, '?lookup=false')))
      .status,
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
        request(projectSiteReportV2Fixture(), {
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
      projectSiteReportAdmissionFixture().authority.readAuthority.context,
    )
    .mockRejectedValueOnce(new DomainError('FORBIDDEN'));
  expect((await commit(request())).status).toBe(403);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});

it.each(['commit', 'receipt'] as const)(
  'withholds %s when report review is removed during SQL',
  async (mode) => {
    const input = projectSiteReportV2Fixture(
      mode === 'commit' ? 'command' : 'receipt-recovery',
    );
    state.rpc.mockImplementation(async () => {
      vi.stubEnv(
        'BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS',
        ids.other,
      );
      return { data: accepted(input), error: null };
    });
    expect(
      (await (mode === 'commit' ? commit : lookup)(request(input))).status,
    ).toBe(403);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  },
);
it.each([undefined, '', 'invalid', ids.organization + ',' + ids.organization])(
  'refuses malformed report review configuration %s before reading a body',
  async (configuration) => {
    vi.stubEnv(
      'BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS',
      configuration,
    );
    const input = request();
    expect((await commit(input)).status).toBe(503);
    expect(input.bodyUsed).toBe(false);
    expect(state.verify).not.toHaveBeenCalled();
  },
);
it('requires the exact tenant in the report-specific review list', async () => {
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS', ids.other);
  expect((await commit(request())).status).toBe(403);
  expect(state.rpc).not.toHaveBeenCalled();
});
it.each(['commit', 'receipt'] as const)(
  'blocks %s when its report review retires during membership verification',
  async (mode) => {
    state.context.mockImplementationOnce(async () => {
      vi.stubEnv(
        'BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS',
        ids.other,
      );
      return projectSiteReportAdmissionFixture().authority.readAuthority
        .context;
    });
    const input = projectSiteReportV2Fixture(
      mode === 'commit' ? 'command' : 'receipt-recovery',
    );
    expect(
      (await (mode === 'commit' ? commit : lookup)(request(input))).status,
    ).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  },
);
it('withholds a committed result after organization authority changes', async () => {
  const context =
    projectSiteReportAdmissionFixture().authority.readAuthority.context;
  state.context
    .mockResolvedValueOnce(context)
    .mockResolvedValueOnce({ ...context, entitlements: [] });
  expect((await commit(request())).status).toBe(409);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it('withholds a committed result after the report feature is retired', async () => {
  state.rpc.mockImplementationOnce(async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_SITE_REPORT_ENABLED', 'false');
    return { data: accepted(), error: null };
  });
  expect((await commit(request())).status).toBe(503);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it.each([
  {},
  { version: 2 },
  { ...projectSiteReportV2Fixture(), extra: true },
  {
    ...projectSiteReportV2Fixture(),
    original: { ...projectSiteReportV2Fixture().original, body: '{}' },
  },
  {
    ...projectSiteReportV2Fixture(),
    original: {
      ...projectSiteReportV2Fixture().original,
      operation: 'report_add',
    },
  },
])('rejects malformed original %# before provider access', async (input) => {
  expect((await commit(request(input))).status).toBe(400);
  expect(state.verify).not.toHaveBeenCalled();
});
it('rejects an oversized retained body before provider access', async () => {
  const input = projectSiteReportV2Fixture();
  input.original.body = 'x'.repeat(131072);
  expect((await commit(request(input))).status).toBe(413);
  expect(state.verify).not.toHaveBeenCalled();
});
it('rejects a malformed bearer token before RPC dispatch', async () => {
  expect(
    (
      await commit(
        request(projectSiteReportV2Fixture(), { authorization: 'bad' }),
      )
    ).status,
  ).toBe(401);
  expect(state.verify).not.toHaveBeenCalled();
  expect(state.rpc).not.toHaveBeenCalled();
});
it('recovers exact older report generation/date using only the receipt wrapper', async () => {
  const input = projectSiteReportV2Fixture('receipt-recovery');
  const command = parseUniversalSiteReportBody(input.original.body);
  command.target.context = ids.other;
  command.values.report_date = '2024-02-29';
  input.original.body = JSON.stringify(command, null, 2);
  state.rpc.mockResolvedValue({ data: accepted(input), error: null });
  const result = await lookup(request(input));
  expect(result.status).toBe(200);
  expect((await result.json()).original.body).toBe(input.original.body);
  expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
    'universal_project_site_report_receipt_v2',
  ]);
});
it.each([
  'organization',
  'project',
  'submission',
  'target',
  'raw-value',
  'extra',
] as const)(
  'does not acknowledge a mismatched %s database receipt',
  async (change) => {
    const data = accepted();
    if (change === 'organization') data.organization_id = ids.other;
    if (change === 'project') data.project_id = ids.other;
    if (change === 'submission') data.submission_id = ids.other;
    if (change === 'target') data.target.context = ids.other;
    if (change === 'raw-value') data.values.worker_count = '8';
    state.rpc.mockResolvedValue({
      data: change === 'extra' ? { ...data, canSubmit: true } : data,
      error: null,
    });
    expect((await commit(request())).status).toBe(503);
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.revalidate).not.toHaveBeenCalled();
  },
);
