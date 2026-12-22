import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import { GET, POST } from '../app/api/whatsapp/calling/route';
import type { MetaCallPermission } from './whatsapp-calling-permission';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  getConnection: vi.fn(),
  graphRequest: vi.fn(),
  rpc: vi.fn(),
  ownerRpc: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({
    from: mocks.from,
    rpc: mocks.ownerRpc,
  }),
}));
vi.mock('@/lib/whatsapp-cloud', async () => ({
  whatsappContext: mocks.context,
  getConnection: mocks.getConnection,
  graphRequest: mocks.graphRequest,
  privateHeaders: { 'Cache-Control': 'private, no-store' },
  validSameOrigin: (await import('./whatsapp-origin')).validSameOrigin,
}));
vi.mock('@/lib/whatsapp-meta-error', () => import('./whatsapp-meta-error'));
vi.mock(
  '@/lib/whatsapp-calling-permission',
  () => import('./whatsapp-calling-permission'),
);
vi.mock(
  '@/lib/whatsapp-calling-config',
  () => import('./whatsapp-calling-config'),
);
vi.mock(
  '@/lib/whatsapp-calling-preflight',
  () => import('./whatsapp-calling-preflight'),
);
vi.mock('@/lib/android-push', () => ({ stopAndroidRing: vi.fn() }));
vi.mock('@/lib/whatsapp-turn', () => ({
  whatsappIceConfigFromEnvironment: vi.fn(),
  whatsappRelayConfigured: vi.fn(),
}));
vi.mock('@/lib/whatsapp-calling-status', () => ({
  metaCallingUpdatePayload: vi.fn(),
}));
vi.mock('@/lib/whatsapp-calling-events', () => ({
  eventForConnection: vi.fn(),
}));

const origin = 'https://business.example';
const organizationId = 'authenticated-organization';
const connectionId = '10000000-0000-4000-8000-000000000001';
const connection = {
  id: connectionId,
  organization_id: organizationId,
  phone_number_id: '111111111111',
  waba_id: '222222222222',
  accessToken: 'test-private-token-never-returned',
};
const ready: MetaCallPermission = {
  permission: { status: 'permanent' },
  actions: [{ action_name: 'start_call', can_perform_action: true }],
};
const pending: MetaCallPermission = {
  permission: { status: 'no_permission' },
  actions: [
    { action_name: 'start_call', can_perform_action: false },
    { action_name: 'send_call_permission_request', can_perform_action: true },
  ],
};
const template = {
  name: 'call_permission_request',
  language: 'en_US',
  status: 'APPROVED',
  components: [
    { type: 'BODY', text: 'May we call you?' },
    { type: 'CALL_PERMISSION_REQUEST' },
  ],
};
let recipientSequence = 0;
let waId: string;

function post(
  action = 'prepare',
  fields: Record<string, unknown> = {},
  requestOrigin = origin,
) {
  return new Request(`${origin}/api/whatsapp/calling`, {
    method: 'POST',
    headers: { origin: requestOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ action, connectionId, waId, ...fields }),
  });
}

function get(action = 'permissions') {
  return new Request(
    `${origin}/api/whatsapp/calling?connectionId=${connectionId}&action=${action}&waId=${waId}`,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('APP_ORIGIN', origin);
  vi.stubEnv('WHATSAPP_CALL_PERMISSION_TEMPLATE_NAME', '');
  vi.stubEnv('WHATSAPP_CALL_PERMISSION_TEMPLATE_LANGUAGE', '');
  waId = String(919870000000 + ++recipientSequence);
  const query = {
    select: mocks.select,
    eq: mocks.eq,
    maybeSingle: mocks.maybeSingle,
  };
  mocks.from.mockReturnValue(query);
  mocks.select.mockReturnValue(query);
  mocks.eq.mockReturnValue(query);
  mocks.maybeSingle.mockResolvedValue({
    data: { opted_out_at: null },
    error: null,
  });
  mocks.context.mockResolvedValue({
    organizationId,
    client: { rpc: mocks.rpc },
  });
  mocks.getConnection.mockResolvedValue(connection);
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.ownerRpc.mockResolvedValue({ data: null, error: null });
  mocks.graphRequest.mockImplementation(
    async (path: string, _token: string, init?: RequestInit) => {
      if (path.includes('/call_permissions?')) return ready;
      if (path.includes('/message_templates?')) return { data: [template] };
      if (path.endsWith('/messages') && init?.method === 'POST')
        return { messages: [{ id: 'wamid.route-test' }] };
      throw new Error(`Unexpected mocked provider operation: ${path}`);
    },
  );
  // No fixture may escape through a real provider/network call.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('NETWORK_NOT_ALLOWED_IN_TEST');
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('calling route preparation protections', () => {
  it('rejects a foreign or missing Origin before authorization and provider access', async () => {
    for (const value of ['', 'https://attacker.example']) {
      expect((await POST(post('prepare', {}, value))).status).toBe(403);
    }
    expect(mocks.context).not.toHaveBeenCalled();
    expect(mocks.graphRequest).not.toHaveBeenCalled();
  });

  it('requires an authenticated authorized tenant before checking permission', async () => {
    mocks.context.mockRejectedValue(new DomainError('UNAUTHENTICATED'));
    expect((await POST(post())).status).toBe(401);
    expect(mocks.getConnection).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.graphRequest).not.toHaveBeenCalled();
  });

  it('does not read another tenant connection after a scoped lookup fails', async () => {
    mocks.getConnection.mockRejectedValue(new DomainError('NOT_FOUND'));
    expect((await POST(post())).status).toBe(404);
    expect(mocks.getConnection).toHaveBeenCalledExactlyOnceWith(
      organizationId,
      connectionId,
    );
    expect(mocks.graphRequest).not.toHaveBeenCalled();
  });

  it.each(['prepare', 'request_permission', 'connect', 'permissions'])(
    'honors local opt-out before %s',
    async (action) => {
      mocks.maybeSingle.mockResolvedValue({
        data: { opted_out_at: '2026-12-19T00:00:00Z' },
        error: null,
      });
      const response =
        action === 'permissions'
          ? await GET(get())
          : await POST(
              post(action, action === 'connect' ? { sdp: 's'.repeat(50) } : {}),
            );
      expect(response.status).toBe(409);
      expect((await response.json()).message).toContain('opted out');
      expect(mocks.eq.mock.calls).toEqual([
        ['organization_id', organizationId],
        ['connection_id', connectionId],
        ['wa_id', waId],
      ]);
      expect(mocks.graphRequest).not.toHaveBeenCalled();
    },
  );

  it('fails closed when the local contact opt-out check is unavailable', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: null,
      error: { message: 'private database detail' },
    });
    const response = await POST(post());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('private database detail');
    expect(mocks.graphRequest).not.toHaveBeenCalled();
  });

  it('uses the authenticated tenant and returns fresh readiness without a messaging-window check', async () => {
    const response = await POST(
      post('prepare', { organizationId: 'attacker-org' }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({
      state: 'ready',
      ready: true,
    });
    expect(mocks.getConnection).toHaveBeenCalledExactlyOnceWith(
      organizationId,
      connectionId,
    );
    expect(mocks.eq).toHaveBeenCalledWith('organization_id', organizationId);
    expect(mocks.graphRequest).toHaveBeenCalledExactlyOnceWith(
      `${connection.phone_number_id}/call_permissions?user_wa_id=${waId}`,
      connection.accessToken,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.ownerRpc).not.toHaveBeenCalled();
  });

  it('polls fresh provider state without sending a permission request or caching readiness', async () => {
    mocks.graphRequest
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(pending);
    for (const expected of [
      'permission_pending',
      'ready',
      'permission_pending',
    ]) {
      const response = await GET(get());
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toContain('no-store');
      const value = await response.json();
      expect(value.state).toBe(expected);
      expect(value.ready).toBe(expected === 'ready');
      expect(value.permission).toHaveProperty('actions');
      expect(JSON.stringify(value)).not.toContain(connection.accessToken);
    }
    expect(mocks.graphRequest).toHaveBeenCalledTimes(3);
    expect(
      mocks.graphRequest.mock.calls.every((call) => call[2] === undefined),
    ).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.ownerRpc).not.toHaveBeenCalled();
  });

  it('still refuses direct connect when fresh Meta authorization is absent', async () => {
    // Readiness can be revoked after the screen prepares a call. A successful
    // prepare must never become a cached authorization for the connect POST.
    mocks.graphRequest.mockResolvedValueOnce(ready).mockResolvedValue(pending);
    expect(await (await POST(post())).json()).toMatchObject({
      state: 'ready',
      ready: true,
    });
    const response = await POST(post('connect', { sdp: 's'.repeat(50) }));
    expect(response.status).toBe(409);
    expect(mocks.graphRequest).toHaveBeenCalledTimes(2);
    expect(mocks.graphRequest.mock.calls.every((call) => !call[2])).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.ownerRpc).not.toHaveBeenCalled();
  });
});

describe('calling route permission requests', () => {
  function requestable(templates = [template]) {
    mocks.graphRequest.mockImplementation(
      async (path: string, _token: string, init?: RequestInit) => {
        if (path.includes('/call_permissions?')) return pending;
        if (path.includes('/message_templates?')) return { data: templates };
        if (path.endsWith('/messages') && init?.method === 'POST')
          return { messages: [{ id: 'wamid.route-test' }] };
        throw new Error(`Unexpected mocked provider operation: ${path}`);
      },
    );
  }

  it('coalesces repeated taps and records only an actual accepted provider message', async () => {
    requestable();
    const responses = await Promise.all([
      POST(post()),
      POST(post()),
      POST(post()),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        state: 'permission_requested',
        ready: false,
        mode: 'interactive',
        messageId: 'wamid.route-test',
      });
    }
    const writes = mocks.graphRequest.mock.calls.filter(
      (call) => call[2]?.method === 'POST',
    );
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]?.[2].body)).toMatchObject({
      to: waId,
      type: 'interactive',
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('whatsapp_window_open', {
      p_organization_id: organizationId,
      p_connection_id: connectionId,
      p_wa_id: waId,
    });
    expect(mocks.ownerRpc).toHaveBeenCalledExactlyOnceWith(
      'whatsapp_message_log_outbound',
      {
        p_organization_id: organizationId,
        p_connection_id: connectionId,
        p_to: waId,
        p_provider_id: 'wamid.route-test',
        p_body: 'May our team call you on WhatsApp to discuss your enquiry?',
        p_type: 'interactive',
      },
    );
  });

  it('uses the configured approved template outside the window', async () => {
    const configured = {
      ...template,
      name: 'service_callback',
      language: 'hi',
    };
    requestable([template, configured]);
    vi.stubEnv('WHATSAPP_CALL_PERMISSION_TEMPLATE_NAME', configured.name);
    vi.stubEnv(
      'WHATSAPP_CALL_PERMISSION_TEMPLATE_LANGUAGE',
      configured.language,
    );
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const response = await POST(post());
    expect(await response.json()).toMatchObject({
      state: 'permission_requested',
      ready: false,
      mode: 'template',
    });
    const writes = mocks.graphRequest.mock.calls.filter(
      (call) => call[2]?.method === 'POST',
    );
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]?.[2].body)).toMatchObject({
      type: 'template',
      template: { name: configured.name, language: { code: 'hi' } },
    });
  });

  it('uses an explicit approved template instead of the configured default', async () => {
    const explicit = { ...template, name: 'sales_callback', language: 'en' };
    requestable([template, explicit]);
    vi.stubEnv('WHATSAPP_CALL_PERMISSION_TEMPLATE_NAME', template.name);
    vi.stubEnv('WHATSAPP_CALL_PERMISSION_TEMPLATE_LANGUAGE', template.language);
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect(
      (
        await POST(
          post('prepare', {
            templateName: explicit.name,
            templateLanguage: 'en',
          }),
        )
      ).status,
    ).toBe(200);
    const writes = mocks.graphRequest.mock.calls.filter(
      (call) => call[2]?.method === 'POST',
    );
    expect(JSON.parse(writes[0]?.[2].body)).toMatchObject({
      type: 'template',
      template: { name: explicit.name, language: { code: 'en' } },
    });
  });

  it('returns template_required without an outbound message when no approved template exists', async () => {
    requestable([]);
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const response = await POST(post());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      state: 'template_required',
      ready: false,
      templates: [],
    });
    expect(mocks.graphRequest.mock.calls.every((call) => !call[2])).toBe(true);
    expect(mocks.ownerRpc).not.toHaveBeenCalled();
    expect((await POST(post('request_permission'))).status).toBe(409);
  });

  it('does not create a synthetic outbound message when the provider request fails', async () => {
    mocks.graphRequest.mockImplementation(async (path: string) => {
      if (path.includes('/call_permissions?')) return pending;
      throw new Error('provider transport failed');
    });
    expect((await POST(post())).status).toBe(500);
    expect(mocks.ownerRpc).not.toHaveBeenCalled();
  });
});

describe('Android answer setup', () => {
  it('returns only the requested offer and no claim with a matching workspace', async () => {
    const { eventForConnection } = await import('./whatsapp-calling-events');
    const { whatsappIceConfigFromEnvironment } =
      await import('./whatsapp-turn');
    mocks.context.mockResolvedValue({
      organizationId,
      userId: 'agent',
      client: { rpc: mocks.rpc },
    });
    const query = {
      select: mocks.select,
      eq: mocks.eq,
      gte: vi.fn(),
      order: vi.fn(),
      limit: vi.fn(),
    };
    for (const method of [query.select, query.eq, query.gte, query.order])
      method.mockReturnValue(query);
    query.limit.mockResolvedValue({ data: [{ payload: {} }], error: null });
    mocks.from.mockReturnValue(query);
    vi.mocked(eventForConnection).mockReturnValue([
      { id: 'call.1' },
      { id: 'call.2' },
    ] as ReturnType<typeof eventForConnection>);
    vi.mocked(whatsappIceConfigFromEnvironment).mockResolvedValue({
      iceServers: [],
      relayConfigured: false,
      credentialExpiresAt: null,
    });
    const req = get('ice&incoming=call.1');
    req.headers.set('x-workspace-scope', 'agent:' + organizationId);
    const result = await GET(req);
    expect(result.status).toBe(200);
    expect((await result.json()).incomingEvents).toEqual([{ id: 'call.1' }]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.graphRequest).not.toHaveBeenCalled();
  });
  it('refuses mismatched workspaces before reading any events', async () => {
    const req = get('ice&incoming=call.1');
    req.headers.set('x-workspace-scope', 'another');
    expect((await GET(req)).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
