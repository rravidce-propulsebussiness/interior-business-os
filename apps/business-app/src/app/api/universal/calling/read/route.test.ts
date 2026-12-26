import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  context: vi.fn(),
  rpc: vi.fn(),
  publicFrom: vi.fn(),
  owner: vi.fn(),
  cookies: vi.fn(),
  ownerRead: vi.fn(),
  network: vi.fn(),
  rows: new Map<string, Record<string, unknown>[]>(),
  reads: [] as {
    table: string;
    columns: string;
    filters: [string, string, unknown][];
  }[],
  error: null as null | { code: string; message: string },
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/database/server', () => ({
  createVerifiedBearerDatabase: state.verify,
  createOwnerProvisioningDatabase: state.owner,
}));
vi.mock('@business-os/database/repository', () => ({
  createRepository: () => ({
    user: vi.fn(),
    context: state.context,
    platformContext: vi.fn(),
    hasEntitlement: vi.fn(),
  }),
}));
vi.mock('@business-os/auth/server', () => ({ serverServices: state.cookies }));
import * as route from './route';
import * as inboxRoute from '../../whatsapp/read/route';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const connectionId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const otherId = '55555555-5555-4555-8555-555555555555';
const membershipId = '66666666-6666-4666-8666-666666666666';
const wabaId = '10000000000001';
const phoneNumberId = '20000000000001';
const callId = 'wacid.example+/==';
const origin = 'https://staging.example.invalid';
const line = { organizationId, connectionId, wabaId, phoneNumberId };
const context = {
  userId,
  organizationId,
  membershipId,
  membershipStatus: 'active',
  roles: [],
  grants: [],
  entitlements: [],
  industryKeys: [],
};
const connection = {
  id: connectionId,
  organization_id: organizationId,
  waba_id: wabaId,
  phone_number_id: phoneNumberId,
  status: 'connected',
};
type Row = Record<string, unknown>;
class Query {
  columns = '';
  filters: [string, string, unknown][] = [];
  maximum = Infinity;
  constructor(
    readonly table: string,
    readonly privileged = false,
  ) {}
  select(columns: string) {
    this.columns = columns;
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push([key, 'eq', value]);
    return this;
  }
  is(key: string, value: unknown) {
    this.filters.push([key, 'eq', value]);
    return this;
  }
  gt(key: string, value: unknown) {
    this.filters.push([key, 'gt', value]);
    return this;
  }
  gte(key: string, value: unknown) {
    this.filters.push([key, 'gte', value]);
    return this;
  }
  order() {
    return this;
  }
  limit(value: number) {
    this.maximum = value;
    return this;
  }
  async execute() {
    state.reads.push({
      table: this.table,
      columns: this.columns,
      filters: this.filters,
    });
    const rows = (state.rows.get(this.table) ?? [])
      .filter((row) =>
        this.filters.every(([key, op, value]) =>
          op === 'eq'
            ? row[key] === value
            : op === 'gt'
              ? String(row[key]) > String(value)
              : String(row[key]) >= String(value),
        ),
      )
      .slice(0, this.maximum)
      .map((row) =>
        Object.fromEntries(
          this.columns.split(',').map((key) => [key, row[key]]),
        ),
      );
    if (this.privileged) state.ownerRead(this.table);
    return { data: rows, error: state.error };
  }
  async maybeSingle() {
    const result = await this.execute();
    return { ...result, data: result.data[0] ?? null };
  }
  then<T>(
    done: (value: {
      data: Row[];
      error: typeof state.error;
    }) => T | PromiseLike<T>,
  ) {
    return this.execute().then(done);
  }
}
function event(patch: Row = {}) {
  return {
    id: callId,
    event: 'connect',
    direction: 'USER_INITIATED',
    from: '919800000000',
    to: '919800000001',
    timestamp: Math.floor(Date.now() / 1000),
    session: { sdp_type: 'offer', sdp: 'fixture SDP' },
    ...patch,
  };
}
function webhook(
  calls: Row[] = [event()],
  phone = phoneNumberId,
  org = organizationId,
  waba = wabaId,
) {
  return {
    organization_id: org,
    waba_id: waba,
    received_at: new Date().toISOString(),
    payload: {
      change: { value: { metadata: { phone_number_id: phone }, calls } },
    },
  };
}
function query(action = 'events') {
  return {
    organizationId,
    connectionId,
    requestId,
    action,
    ...(action === 'events' ? { callId } : {}),
  };
}
function request(
  values: Record<string, string> = query(),
  headers: Record<string, string> = {},
  suffix = '',
) {
  return new Request(
    origin +
      '/api/universal/calling/read?' +
      new URLSearchParams(values).toString() +
      suffix,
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
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T12:00:00Z'));
  state.rows.clear();
  state.reads.length = 0;
  state.error = null;
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'true');
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS', organizationId);
  vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_CALLING_ENABLED', 'true');
  vi.stubEnv(
    'BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_LINES',
    JSON.stringify([line]),
  );
  state.publicFrom.mockImplementation((table: string) => new Query(table));
  state.verify.mockResolvedValue({
    user: { id: userId },
    client: { rpc: state.rpc, from: state.publicFrom },
  });
  state.context.mockResolvedValue(structuredClone(context));
  state.rpc.mockResolvedValue({
    data: { manager: true, line: null, roles: [] },
    error: null,
  });
  state.owner.mockReturnValue({
    from: (table: string) => new Query(table, true),
  });
  state.rows.set('whatsapp_business_connections', [
    { ...connection, token_ciphertext: 'must never be selected' },
  ]);
  state.rows.set('whatsapp_webhook_events', [webhook()]);
  state.rows.set('whatsapp_calls', [
    {
      connection_id: connectionId,
      organization_id: organizationId,
      provider_call_id: callId,
      direction: 'USER_INITIATED',
      status: 'ringing',
      ended_at: null,
      assigned_user_id: null,
      started_at: new Date(Date.now() - 20000).toISOString(),
    },
  ]);
  state.network.mockRejectedValue(
    new Error('No provider/network access allowed'),
  );
  vi.stubGlobal('fetch', state.network);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fixed staging calling reads', () => {
  it('returns only explicit-call provider events with no complete-history or control claim', async () => {
    const response = await route.GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.json();
    expect(body).toEqual({
      version: 1,
      requestId,
      scope: { userId, organizationId },
      connectionId,
      action: 'events',
      callId,
      events: [event()],
      window: { seconds: 180, complete: false, deletionsAuthoritative: false },
    });
    expect(state.verify).toHaveBeenCalledTimes(2);
    expect(
      state.rpc.mock.calls.every(([name]) => name === 'whatsapp_access'),
    ).toBe(true);
    expect(state.publicFrom).toHaveBeenCalledWith(
      'whatsapp_business_connections',
    );
    expect(
      state.reads
        .filter((read) => read.table === 'whatsapp_business_connections')
        .every(
          (read) =>
            read.columns ===
            'id,organization_id,waba_id,phone_number_id,status',
        ),
    ).toBe(true);
    expect(state.network).not.toHaveBeenCalled();
    expect(state.cookies).not.toHaveBeenCalled();
    expect(route).not.toHaveProperty('POST');
  });
  it('returns generic incoming metadata only when the current unclaimed call has a reviewed provider-line offer', async () => {
    vi.useFakeTimers();
    const response = await route.GET(request(query('incoming')));
    expect(await response.json()).toMatchObject({
      action: 'incoming',
      call: { id: callId, remainingMs: 40000 },
    });
    const callRead = state.reads.find(
      (read) => read.table === 'whatsapp_calls',
    )!;
    expect(callRead.filters).toEqual(
      expect.arrayContaining([
        ['organization_id', 'eq', organizationId],
        ['connection_id', 'eq', connectionId],
        ['status', 'eq', 'ringing'],
        ['assigned_user_id', 'eq', null],
        ['ended_at', 'eq', null],
      ]),
    );
    expect(callRead.columns).not.toContain('customer');
  });
  it('honors exactly the assigned canonical line without requiring a manager', async () => {
    state.rpc.mockResolvedValue({
      data: { manager: false, line: connectionId, roles: [] },
      error: null,
    });
    expect((await route.GET(request())).status).toBe(200);
  });
  it.each([null, otherId])(
    'does not allow CRM permission or a different assigned line to grant calling access',
    async (assignedLine) => {
      state.context.mockResolvedValue({
        ...context,
        grants: [{ permission: 'lead.view', scope: { kind: 'organization' } }],
        entitlements: ['crm'],
      });
      state.rpc.mockResolvedValue({
        data: { manager: false, line: assignedLine, roles: [] },
        error: null,
      });
      expect((await route.GET(request())).status).toBe(403);
      expect(state.owner).not.toHaveBeenCalled();
    },
  );
  it.each(['production', ''])(
    'fails closed outside approved environments: %s',
    async (environment) => {
      vi.stubEnv('APP_ENV', environment);
      expect((await route.GET(request())).status).toBe(503);
      expect(state.verify).not.toHaveBeenCalled();
    },
  );
  it('requires both explicit staging feature switches', async () => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_CALLING_ENABLED', 'false');
    expect((await route.GET(request())).status).toBe(503);
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_CALLING_ENABLED', 'true');
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_ENABLED', 'false');
    expect((await route.GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each([
    '',
    '[]',
    '{}',
    'not json',
    JSON.stringify([line, line]),
    JSON.stringify([{ ...line, organizationId: otherId }]),
    JSON.stringify([{ ...line, phoneNumberId: '*' }]),
    JSON.stringify([
      { ...line, providerToken: 'must not configure secrets here' },
    ]),
  ])('fails closed for invalid provider-line enrollment %#', async (config) => {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_LINES', config);
    expect((await route.GET(request())).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it.each([{ organizationId: otherId }, { connectionId: otherId }])(
    'rejects a non-enrolled scope before auth or data reads',
    async (patch) => {
      expect((await route.GET(request({ ...query(), ...patch }))).status).toBe(
        403,
      );
      expect(state.verify).not.toHaveBeenCalled();
      expect(state.owner).not.toHaveBeenCalled();
    },
  );
  it.each([
    { waba_id: '99999999999999' },
    { phone_number_id: '99999999999999' },
    { organization_id: otherId },
    { status: 'disconnected' },
  ])(
    'requires current caller-RLS connection metadata to match the exact reviewed provider tuple',
    async (patch) => {
      state.rows.set('whatsapp_business_connections', [
        { ...connection, ...patch },
      ]);
      expect((await route.GET(request())).status).toBe(403);
      expect(state.owner).not.toHaveBeenCalled();
    },
  );
  it('filters other organizations, WABAs, provider phone IDs and call IDs from webhook results', async () => {
    state.rows.set('whatsapp_webhook_events', [
      webhook(),
      webhook([event()], phoneNumberId, otherId),
      webhook([event()], phoneNumberId, organizationId, '99999999999999'),
      webhook([event()], '99999999999999'),
      webhook([event({ id: 'wacid.another' })]),
    ]);
    const body = await (await route.GET(request())).json();
    expect(body.events).toEqual([event()]);
  });
  it('excludes synthetic outbound rows that cannot prove a historical provider phone mapping', async () => {
    state.rows.set('whatsapp_webhook_events', [
      {
        organization_id: organizationId,
        waba_id: wabaId,
        received_at: new Date().toISOString(),
        payload: {
          kind: 'outbound_call',
          connection_id: connectionId,
          call_id: callId,
          to: 'private old provider customer',
          timestamp: Math.floor(Date.now() / 1000),
        },
      },
    ]);
    expect(await (await route.GET(request())).json()).toMatchObject({
      events: [],
    });
    expect(
      await (await route.GET(request(query('incoming')))).json(),
    ).toMatchObject({ call: null });
  });
  it.each(['terminate', 'reject', 'accept'])(
    'does not revive an incoming offer after observing %s',
    async (eventName) => {
      state.rows.set('whatsapp_webhook_events', [
        webhook([event(), event({ event: eventName })]),
      ]);
      expect(
        await (await route.GET(request(query('incoming')))).json(),
      ).toMatchObject({ call: null });
    },
  );
  it.each([-100, 20])(
    'rejects stale or implausibly future incoming provider offers (%i seconds)',
    async (seconds) => {
      state.rows.set('whatsapp_webhook_events', [
        webhook([
          event({ timestamp: Math.floor(Date.now() / 1000) + seconds }),
        ]),
      ]);
      expect(
        await (await route.GET(request(query('incoming')))).json(),
      ).toMatchObject({ call: null });
    },
  );
  it('never represents an empty recent window as proof the call ended', async () => {
    state.rows.set('whatsapp_webhook_events', []);
    expect(await (await route.GET(request())).json()).toMatchObject({
      events: [],
      window: { complete: false, deletionsAuthoritative: false },
    });
  });
  it('bounds event count and rejects a selected response exceeding the UTF-8 byte limit', async () => {
    state.rows.set('whatsapp_webhook_events', [
      webhook(Array.from({ length: 60 }, () => event())),
    ]);
    expect((await (await route.GET(request())).json()).events).toHaveLength(50);
    state.rows.set('whatsapp_webhook_events', [
      webhook(
        Array.from({ length: 10 }, () =>
          event({ session: { sdp_type: 'offer', sdp: 'x'.repeat(150000) } }),
        ),
      ),
    ]);
    expect((await route.GET(request())).status).toBe(503);
  });
  it('fails closed for malformed selected event fields', async () => {
    state.rows.set('whatsapp_webhook_events', [
      webhook([event({ timestamp: 'invalid' })]),
    ]);
    expect((await route.GET(request())).status).toBe(503);
  });
  it('rechecks provider identity after the read and suppresses the body on revocation', async () => {
    state.verify
      .mockResolvedValueOnce({
        user: { id: userId },
        client: { rpc: state.rpc, from: state.publicFrom },
      })
      .mockRejectedValueOnce(new DomainError('UNAUTHENTICATED'));
    const response = await route.GET(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'UNAUTHENTICATED' });
  });
  it('rechecks canonical line authority and current provider mapping after the read', async () => {
    state.rpc
      .mockResolvedValueOnce({
        data: { manager: true, line: null, roles: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { manager: false, line: otherId, roles: [] },
        error: null,
      });
    expect((await route.GET(request())).status).toBe(403);
    state.rpc.mockResolvedValue({
      data: { manager: true, line: null, roles: [] },
      error: null,
    });
    state.ownerRead.mockImplementation(() =>
      state.rows.set('whatsapp_business_connections', [
        { ...connection, phone_number_id: '99999999999999' },
      ]),
    );
    expect((await route.GET(request())).status).toBe(403);
  });
  it('rechecks the reviewed test-line tuple after the read', async () => {
    state.ownerRead.mockImplementation(() =>
      vi.stubEnv(
        'BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_LINES',
        JSON.stringify([{ ...line, phoneNumberId: '99999999999999' }]),
      ),
    );
    expect((await route.GET(request())).status).toBe(403);
  });
  it.each([
    'connect',
    'accept',
    'reject',
    'terminate',
    'claim',
    'release',
    'heartbeat',
    'ice',
    'settings',
    'sip_credentials',
  ])('has no %s action or dispatch fallback', async (action) => {
    expect((await route.GET(request({ ...query(), action }))).status).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.network).not.toHaveBeenCalled();
  });
  it('rejects missing call identity, extra incoming fields and repeated query parameters', async () => {
    const missing = query();
    delete missing.callId;
    expect((await route.GET(request(missing))).status).toBe(400);
    expect(
      (await route.GET(request({ ...query('incoming'), callId }))).status,
    ).toBe(400);
    expect(
      (await route.GET(request(query(), {}, '&connectionId=' + otherId)))
        .status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it('rejects foreign browser origins and cookie-only requests, retaining same-origin bearer support', async () => {
    expect(
      (await route.GET(request(query(), { origin: 'https://foreign.invalid' })))
        .status,
    ).toBe(403);
    expect(
      (
        await route.GET(
          request(query(), { authorization: '', cookie: 'fake=session' }),
        )
      ).status,
    ).toBe(401);
    expect((await route.GET(request(query(), { origin }))).status).toBe(200);
  });
  it('suppresses database/provider implementation details', async () => {
    state.error = { code: 'XX000', message: 'private provider details' };
    const response = await route.GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'UNAVAILABLE' });
  });
});

describe('reviewed calling line directory', () => {
  const secondLine = {
    ...line,
    connectionId: otherId,
    phoneNumberId: '20000000000002',
  };
  const directory = { organizationId, requestId, action: 'lines' };

  function twoLines() {
    vi.stubEnv(
      'BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_LINES',
      JSON.stringify([line, secondLine]),
    );
    state.rows.set('whatsapp_business_connections', [
      connection,
      {
        ...connection,
        id: otherId,
        phone_number_id: secondLine.phoneNumberId,
        token_ciphertext: 'not a directory field',
      },
    ]);
  }

  it('lists exact reviewed connected lines for a manager without provider data', async () => {
    twoLines();
    const response = await route.GET(request(directory));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      version: 1,
      requestId,
      scope: { userId, organizationId },
      action: 'lines',
      lines: [connectionId, otherId],
    });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(state.verify).toHaveBeenCalledTimes(2);
    expect(state.owner).not.toHaveBeenCalled();
    expect(state.network).not.toHaveBeenCalled();
  });

  it('only reads the exact assigned line for a non-manager', async () => {
    twoLines();
    state.rpc.mockResolvedValue({
      data: { manager: false, line: otherId, roles: [] },
      error: null,
    });
    expect(await (await route.GET(request(directory))).json()).toMatchObject({
      lines: [otherId],
    });
    expect(state.reads).toHaveLength(2);
    expect(
      state.reads.every((read) =>
        read.filters.some(
          ([key, op, id]) => key === 'id' && op === 'eq' && id === otherId,
        ),
      ),
    ).toBe(true);
  });

  it('does not read any line rows for a user without WhatsApp access', async () => {
    twoLines();
    state.rpc.mockResolvedValue({
      data: { manager: false, line: null, roles: [] },
      error: null,
    });
    expect(await (await route.GET(request(directory))).json()).toMatchObject({
      lines: [],
    });
    expect(state.publicFrom).not.toHaveBeenCalled();
    expect(state.owner).not.toHaveBeenCalled();
  });

  it('excludes disconnected, mismatched and unreviewed provider mappings', async () => {
    twoLines();
    state.rows.set('whatsapp_business_connections', [
      { ...connection, status: 'disconnected' },
      { ...connection, id: otherId },
    ]);
    expect(await (await route.GET(request(directory))).json()).toMatchObject({
      lines: [],
    });
  });

  it('suppresses a directory result on permission change', async () => {
    twoLines();
    state.rpc
      .mockResolvedValueOnce({
        data: { manager: true, line: null, roles: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { manager: false, line: otherId, roles: [] },
        error: null,
      });
    const response = await route.GET(request(directory));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'FORBIDDEN' });
  });

  it('rejects production, foreign organizations and extra parameters', async () => {
    expect(
      (await route.GET(request({ ...directory, connectionId }))).status,
    ).toBe(400);
    expect(
      (await route.GET(request({ ...directory, organizationId: otherId })))
        .status,
    ).toBe(403);
    vi.stubEnv('APP_ENV', 'production');
    expect((await route.GET(request(directory))).status).toBe(503);
    expect(state.verify).not.toHaveBeenCalled();
  });
});

describe('reviewed staging WhatsApp conversations', () => {
  const contact = {
    id: otherId,
    wa_id: '919800000000',
    name: 'Synthetic contact',
    opted_out: false,
    last_message_at: '2026-12-25T11:59:00Z',
  };
  const preview = {
    ...contact,
    unread: true,
    last_message: 'Fixture preview',
    last_direction: 'inbound',
    last_status: 'received',
    last_type: 'text',
  };
  const message = {
    id: membershipId,
    direction: 'inbound',
    type: 'text',
    body: 'Fixture message',
    status: 'received',
    occurred_at: contact.last_message_at,
  };
  function conversation(action = 'inbox', extra: Record<string, string> = {}) {
    return request({
      organizationId,
      connectionId,
      requestId,
      action,
      ...(action === 'inbox'
        ? { page: '1' }
        : { contactId: contact.id, waId: contact.wa_id }),
      ...extra,
    });
  }
  function enable(result: unknown) {
    vi.stubEnv('BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_READ_ENABLED', 'true');
    state.rpc.mockImplementation(async (name: string) => ({
      data:
        name === 'whatsapp_access'
          ? { manager: false, line: connectionId, roles: [] }
          : result,
      error: null,
    }));
  }

  it('requires an explicit additional gate and rejects extra parameters', async () => {
    expect((await inboxRoute.GET(conversation())).status).toBe(503);
    enable({ rows: [], total: 0 });
    expect(
      (await inboxRoute.GET(conversation('inbox', { waId: contact.wa_id })))
        .status,
    ).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it('reads an assigned line through the existing canonical RPC and projects only safe fields', async () => {
    enable({
      rows: [{ ...preview, provider_token: 'not a response field' }],
      total: 30,
      raw_payload: 'not a response field',
    });
    const response = await inboxRoute.GET(conversation());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({
      version: 1,
      requestId,
      scope: { userId, organizationId },
      connectionId,
      action: 'inbox',
      complete: false,
      deletionsAuthoritative: false,
      page: 1,
      rows: [preview],
      hasMore: true,
    });
    expect(state.rpc).toHaveBeenCalledWith('whatsapp_workspace_read', {
      p_organization_id: organizationId,
      p_connection_id: connectionId,
      p_section: 'inbox',
      p_page: 1,
      p_search: '',
    });
    expect(state.verify).toHaveBeenCalledTimes(2);
    expect(state.owner).not.toHaveBeenCalled();
    expect(state.network).not.toHaveBeenCalled();
  });

  it('returns only the exact selected contact and strips provider and quote metadata', async () => {
    enable({
      contact: { ...contact, template_opt_in_source: 'private metadata' },
      rows: [{ ...message, provider_id: 'private provider id', quote: {} }],
    });
    const response = await inboxRoute.GET(conversation('thread'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      contact,
      rows: [message],
      complete: false,
      deletionsAuthoritative: false,
    });
    expect(state.rpc).toHaveBeenCalledWith('whatsapp_workspace_read', {
      p_organization_id: organizationId,
      p_connection_id: connectionId,
      p_section: 'thread',
      p_page: 1,
      p_search: '',
      p_wa_id: contact.wa_id,
    });
  });

  it('suppresses mismatched contacts and invalid duplicate response rows', async () => {
    enable({ contact: { ...contact, id: membershipId }, rows: [message] });
    expect((await inboxRoute.GET(conversation('thread'))).status).toBe(403);
    enable({ rows: [preview, preview], total: 2 });
    expect((await inboxRoute.GET(conversation())).status).toBe(503);
  });

  it('never reads a foreign line or returns data after line revocation', async () => {
    enable({ rows: [preview], total: 1 });
    state.rpc.mockResolvedValueOnce({
      data: { manager: false, line: membershipId, roles: [] },
      error: null,
    });
    expect((await inboxRoute.GET(conversation())).status).toBe(403);
    expect(
      state.rpc.mock.calls.some(([name]) => name === 'whatsapp_workspace_read'),
    ).toBe(false);
    state.rpc
      .mockResolvedValueOnce({
        data: { manager: false, line: connectionId, roles: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { rows: [preview], total: 1 },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { manager: false, line: null, roles: [] },
        error: null,
      });
    expect((await inboxRoute.GET(conversation())).status).toBe(403);
    expect(state.owner).not.toHaveBeenCalled();
  });
});
