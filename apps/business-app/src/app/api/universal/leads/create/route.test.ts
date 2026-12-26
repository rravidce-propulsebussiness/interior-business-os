import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import {
  universalLeadCreateExpected,
  universalLeadCreateOrigin,
  type UniversalLeadCreatePurpose,
} from '@business-os/core/universal-lead-create-admission';
import {
  leadCreateAdmissionFixture,
  leadCreateBody,
  leadCreateIds as ids,
  leadCreateScope,
} from '../../../../../../../../packages/core/src/universal-lead-create.test-support';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  cookie: vi.fn(),
  rpc: vi.fn(),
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
import { GET } from './admission/route';
import { POST as commit } from './commit/route';
import { POST as receipt } from './receipt/route';

const base = 'https://staging.example.invalid';
function rpcAdmission(purpose: UniversalLeadCreatePurpose = 'command') {
  const value = leadCreateAdmissionFixture(purpose);
  return {
    version: value.version,
    scope: value.scope,
    purpose: value.purpose,
    authority: value.authority,
    catalog: value.catalog,
  };
}
function command(purpose: 'command' | 'receipt-recovery' = 'command') {
  return {
    version: 1,
    original: {
      scope: leadCreateScope,
      id: ids.submission,
      operation: 'lead_create',
      body: JSON.stringify(leadCreateBody(), null, 2),
    },
    origin: universalLeadCreateOrigin(leadCreateAdmissionFixture()),
    expected: universalLeadCreateExpected(leadCreateAdmissionFixture(purpose)),
  };
}
function confirmed() {
  const input = command();
  return {
    version: 1,
    outcome: 'confirmed',
    original: input.original,
    origin: input.origin,
    receipt: {
      operation: 'lead_create',
      submissionId: String(ids.submission),
      draftId: String(ids.draft),
      leadId: ids.lead,
      leadNumber: 'LEAD-2026-000001',
      committedVersion: 1,
    },
  };
}
function get(
  purpose = 'command',
  suffix = '',
  headers: Record<string, string> = {
    authorization: 'Bearer fixture.bearer.token',
  },
) {
  return new Request(
    `${base}/api/universal/leads/create/admission?organizationId=${ids.org}&requestId=${ids.request}&${purpose.endsWith('directory') ? '' : `draftId=${ids.draft}&`}purpose=${purpose}${suffix}`,
    { headers },
  );
}
function post(
  value: unknown = command(),
  headers: Record<string, string> = {},
  path = 'commit',
) {
  return new Request(`${base}/api/universal/leads/create/${path}`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer fixture.bearer.token',
      'content-type': 'application/json',
      ...headers,
    },
    body: typeof value === 'string' ? value : JSON.stringify(value),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T12:00:01.000Z'));
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('APP_ORIGIN', base);
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', ids.org);
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ORGANIZATION_IDS', ids.org);
  state.verify.mockResolvedValue({
    client: { rpc: state.rpc },
    user: { id: ids.user },
  });
  state.context.mockResolvedValue(
    leadCreateAdmissionFixture().authority.readAuthority.context,
  );
  state.rpc.mockImplementation(
    async (name: string, args: { p_purpose?: UniversalLeadCreatePurpose }) => ({
      data:
        name === 'universal_lead_create_admission'
          ? rpcAdmission(args.p_purpose)
          : confirmed(),
      error: null,
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('create admission HTTP boundary', () => {
  it.each([
    'command',
    'receipt-recovery',
    'draft-directory',
    'receipt-directory',
  ] as const)(
    'returns original finite %s proof after fresh provider/context observations',
    async (purpose) => {
      state.context.mockResolvedValue(
        leadCreateAdmissionFixture(purpose).authority.readAuthority.context,
      );
      const response = await GET(get(purpose));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(
        leadCreateAdmissionFixture(purpose),
      );
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(state.verify).toHaveBeenCalledTimes(2);
      expect(state.cookie).not.toHaveBeenCalled();
      expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
        'universal_lead_create_admission',
        'universal_lead_create_admission',
      ]);
    },
  );
  it.each([
    ['APP_ENV', 'production'],
    ['BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false'],
    ['BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', ''],
    ['BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ENABLED', 'false'],
    ['BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ORGANIZATION_IDS', ''],
    [
      'BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ORGANIZATION_IDS',
      `${ids.org},${ids.org}`,
    ],
  ])('fails closed for %s', async (name, value) => {
    vi.stubEnv(name, value);
    expect((await GET(get())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each(['&unknown=true', `&draftId=${ids.draft}`, '&organizationId=other'])(
    'rejects unsupported/duplicate query %s',
    async (suffix) => {
      expect((await GET(get('command', suffix))).status).toBe(400);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );
  it('ignores cookies and rejects missing bearer', async () => {
    expect(
      (await GET(get('command', '', { cookie: 'session=fixture' }))).status,
    ).toBe(401);
    expect(state.cookie).not.toHaveBeenCalled();
  });
  it('rejects cross-origin calls', async () => {
    expect(
      (
        await GET(
          get('command', '', {
            authorization: 'Bearer fixture.bearer.token',
            origin: 'https://other.invalid',
          }),
        )
      ).status,
    ).toBe(403);
  });
  it.each(['lead.create', 'lead.view'])(
    'requires canonical organization grant %s',
    async (permission) => {
      const context =
        leadCreateAdmissionFixture().authority.readAuthority.context;
      context.grants = context.grants.filter(
        (grant) => grant.permission !== permission,
      );
      state.context.mockResolvedValue(context);
      expect((await GET(get())).status).toBe(403);
      expect(state.rpc).not.toHaveBeenCalled();
    },
  );
  it('does not flatten branch-only create permission', async () => {
    const context =
      leadCreateAdmissionFixture().authority.readAuthority.context;
    context.grants[1] = {
      permission: 'lead.create',
      scope: { kind: 'branch', branchId: ids.org },
    };
    state.context.mockResolvedValue(context);
    expect((await GET(get())).status).toBe(403);
  });
  it.each([
    'account',
    'context',
    'catalog',
    'enrollment',
    'deadline',
    'rollback',
  ] as const)('rejects changed final %s proof', async (kind) => {
    if (kind === 'account')
      state.verify
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: ids.user },
        })
        .mockResolvedValueOnce({
          client: { rpc: state.rpc },
          user: { id: ids.lead },
        });
    else if (kind === 'context')
      state.context
        .mockResolvedValueOnce(
          leadCreateAdmissionFixture().authority.readAuthority.context,
        )
        .mockRejectedValueOnce(new DomainError('FORBIDDEN'));
    else {
      const after = rpcAdmission();
      if (kind === 'catalog') after.authority.catalogEpoch = 'f'.repeat(64);
      if (kind === 'enrollment')
        after.authority.createEnrollment.generation = ids.lead;
      if (kind === 'deadline')
        after.authority.expiresAt = '2026-12-25T12:04:00.000Z';
      if (kind === 'rollback')
        after.authority.observedAt = after.authority.readAuthority.observedAt =
          '2026-12-25T11:59:59.000Z';
      state.rpc
        .mockResolvedValueOnce({ data: rpcAdmission(), error: null })
        .mockResolvedValueOnce({ data: after, error: null });
    }
    expect((await GET(get())).status).not.toBe(200);
  });
  it.each([
    ['42501', 403],
    ['40001', 409],
    ['54000', 413],
    ['22023', 422],
    ['private-driver-error', 503],
  ] as const)('sanitizes RPC %s', async (code, status) => {
    state.rpc.mockResolvedValue({
      data: null,
      error: { code, message: 'private-sensitive-fixture' },
    });
    const response = await GET(get());
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain('private-sensitive');
  });
});

describe('fixed lead create delivery and exact recovery', () => {
  it('retains original text and generated identity from SQL, using the canonical fixed writer once', async () => {
    const response = await commit(post());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(confirmed());
    const writes = state.rpc.mock.calls.filter(
      ([name]) => name === 'universal_lead_create_commit',
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]![1].p_original).toBe(command().original.body);
    expect(writes[0]![1].p_submission).toBe(ids.submission);
    expect(writes[0]![1]).not.toHaveProperty('leadId');
  });
  it('receipt absence is unknown and never calls any writer', async () => {
    state.context.mockResolvedValue(
      leadCreateAdmissionFixture('receipt-recovery').authority.readAuthority
        .context,
    );
    state.rpc.mockImplementation(async (name: string) => ({
      data:
        name === 'universal_lead_create_admission'
          ? rpcAdmission('receipt-recovery')
          : null,
      error: null,
    }));
    const response = await receipt(
      post(command('receipt-recovery'), {}, 'receipt'),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      outcome: 'unknown',
      original: command().original,
      origin: command().origin,
      receipt: null,
    });
    expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
      'universal_lead_create_admission',
      'universal_lead_create_receipt_read',
      'universal_lead_create_admission',
    ]);
  });
  it('recovery uses fresh expected authority but retains historical origin unchanged', async () => {
    const input = command('receipt-recovery');
    input.origin.enrollmentGeneration = ids.lead;
    const result = { ...confirmed(), origin: input.origin };
    state.context.mockResolvedValue(
      leadCreateAdmissionFixture('receipt-recovery').authority.readAuthority
        .context,
    );
    state.rpc.mockImplementation(async (name: string) => ({
      data:
        name === 'universal_lead_create_admission'
          ? rpcAdmission('receipt-recovery')
          : result,
      error: null,
    }));
    const response = await receipt(post(input, {}, 'receipt'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });
  it.each(['body', 'origin', 'submission', 'draft', 'version'] as const)(
    'refuses a mismatched retained %s confirmation',
    async (kind) => {
      const result = confirmed();
      if (kind === 'body')
        result.original.body = JSON.stringify(leadCreateBody());
      if (kind === 'origin') result.origin.enrollmentGeneration = ids.lead;
      if (kind === 'submission') result.receipt.submissionId = ids.lead;
      if (kind === 'draft') result.receipt.draftId = ids.lead;
      if (kind === 'version') result.receipt.committedVersion = 2;
      state.rpc.mockImplementation(async (name: string) => ({
        data:
          name === 'universal_lead_create_admission' ? rpcAdmission() : result,
        error: null,
      }));
      expect((await commit(post())).status).toBe(503);
    },
  );
  it('does not send expired proof to SQL delivery', async () => {
    vi.setSystemTime(new Date('2026-12-25T12:05:00.000Z'));
    expect((await commit(post())).status).toBe(409);
    expect(
      state.rpc.mock.calls.some(
        ([name]) => name === 'universal_lead_create_commit',
      ),
    ).toBe(false);
  });
  it('suppresses a result after post-write account retirement without resending', async () => {
    state.verify
      .mockResolvedValueOnce({
        client: { rpc: state.rpc },
        user: { id: ids.user },
      })
      .mockResolvedValueOnce({
        client: { rpc: state.rpc },
        user: { id: ids.lead },
      });
    expect((await commit(post())).status).toBe(401);
    expect(
      state.rpc.mock.calls.filter(
        ([name]) => name === 'universal_lead_create_commit',
      ),
    ).toHaveLength(1);
  });
  it.each([
    ['40001', 409],
    ['42501', 403],
    ['22023', 422],
    ['54000', 413],
    ['XX000', 503],
  ] as const)('never retries failure %s', async (code, status) => {
    state.rpc.mockImplementation(async (name: string) =>
      name === 'universal_lead_create_admission'
        ? { data: rpcAdmission(), error: null }
        : { data: null, error: { code } },
    );
    expect((await commit(post())).status).toBe(status);
    expect(
      state.rpc.mock.calls.filter(
        ([name]) => name === 'universal_lead_create_commit',
      ),
    ).toHaveLength(1);
  });
  it.each([
    ['content-type', 'text/plain', 415],
    ['content-encoding', 'gzip', 415],
    ['content-length', '131073', 413],
  ] as const)('enforces %s', async (header, value, status) => {
    expect((await commit(post(command(), { [header]: value }))).status).toBe(
      status,
    );
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('bounds actual bytes and rejects nested duplicate keys before provider work', async () => {
    expect((await commit(post(' '.repeat(131073)))).status).toBe(413);
    const input = command();
    input.original.body = input.original.body.replace(
      '"name":',
      '"name":"other","name":',
    );
    expect((await commit(post(input))).status).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
});
