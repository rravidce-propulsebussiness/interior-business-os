import { describe, expect, it, vi } from 'vitest';
import {
  callPreparationState,
  createCallPermissionRequestGuard,
  prepareWhatsAppCall,
  type CallPreparation,
} from './whatsapp-calling-preflight';
import type { MetaCallPermission } from './whatsapp-calling-permission';
import type { CallPermissionTemplate } from './whatsapp-calling-config';

const waId = '919876543210';
const pending: MetaCallPermission = {
  permission: { status: 'no_permission' },
  actions: [
    { action_name: 'start_call', can_perform_action: false },
    { action_name: 'send_call_permission_request', can_perform_action: true },
  ],
};
const callable: MetaCallPermission = {
  permission: { status: 'permanent' },
  actions: [{ action_name: 'start_call', can_perform_action: true }],
};
const template: CallPermissionTemplate = {
  name: 'call_permission_request',
  language: 'en_US',
  status: 'APPROVED',
  components: [
    { type: 'BODY', text: 'May our team call you on WhatsApp?' },
    { type: 'CALL_PERMISSION_REQUEST' },
  ],
};

function dependencies(permission = pending) {
  return {
    readPermission: vi.fn(async () => permission),
    windowOpen: vi.fn(async () => true),
    templates: vi.fn(async (): Promise<CallPermissionTemplate[]> => [template]),
    send: vi.fn(async () => ({ messageId: 'wamid.test', logged: true })),
    once: (work: () => Promise<CallPreparation>) => work(),
  };
}

describe('WhatsApp call preparation', () => {
  it('allows a fresh provider-authorized call without consulting the messaging window', async () => {
    const deps = dependencies(callable);
    deps.windowOpen.mockResolvedValue(false);
    const result = await prepareWhatsAppCall({ waId }, deps);
    expect(result).toEqual({
      state: 'ready',
      ready: true,
      message: 'Ready to call on WhatsApp.',
      canRequestPermission: false,
    });
    // Meta may return permanent for quality-based default callability. The
    // result must not claim that this represents an explicit customer grant.
    expect(result.message).not.toMatch(/approved|granted|consented/i);
    expect(deps.readPermission).toHaveBeenCalledOnce();
    expect(deps.windowOpen).not.toHaveBeenCalled();
    expect(deps.templates).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('requests permission inside the window without marking the call ready', async () => {
    const deps = dependencies();
    const result = await prepareWhatsAppCall({ waId }, deps);
    expect(result).toMatchObject({
      state: 'permission_requested',
      ready: false,
      canRequestPermission: false,
      mode: 'interactive',
      messageId: 'wamid.test',
      logged: true,
    });
    expect(deps.readPermission).toHaveBeenCalledTimes(2);
    expect(deps.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: waId,
        type: 'interactive',
        interactive: expect.objectContaining({
          type: 'call_permission_request',
        }),
      }),
      null,
    );
    expect(deps.templates).not.toHaveBeenCalled();
  });

  it('automatically uses an approved static template after the messaging window closes', async () => {
    const deps = dependencies();
    deps.windowOpen.mockResolvedValue(false);
    expect(await prepareWhatsAppCall({ waId }, deps)).toMatchObject({
      state: 'permission_requested',
      ready: false,
      mode: 'template',
    });
    expect(deps.send).toHaveBeenCalledExactlyOnceWith(
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: waId,
        type: 'template',
        template: {
          name: template.name,
          language: { code: template.language },
        },
      },
      template,
    );
  });

  it('uses the exact preferred template and language after approval validation', async () => {
    const preferred = { ...template, name: 'team_callback', language: 'hi' };
    const deps = dependencies();
    deps.windowOpen.mockResolvedValue(false);
    deps.templates.mockResolvedValue([template, preferred]);
    await prepareWhatsAppCall(
      { waId, preferredTemplate: { name: preferred.name, language: 'hi' } },
      deps,
    );
    expect(deps.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: { name: preferred.name, language: { code: 'hi' } },
      }),
      preferred,
    );
  });

  it('does not substitute another template for a missing configured selection', async () => {
    const deps = dependencies();
    deps.windowOpen.mockResolvedValue(false);
    const result = await prepareWhatsAppCall(
      { waId, preferredTemplate: { name: 'missing', language: 'en_US' } },
      deps,
    );
    expect(result).toMatchObject({
      state: 'template_required',
      ready: false,
      templates: [{ name: template.name, language: template.language }],
    });
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('does not guess variable values, media, or unapproved template content', async () => {
    const deps = dependencies();
    deps.windowOpen.mockResolvedValue(false);
    deps.templates.mockResolvedValue([
      { ...template, name: 'review', status: 'PENDING' },
      {
        ...template,
        name: 'variable',
        components: [
          { type: 'BODY', text: 'Hello {{1}}' },
          { type: 'CALL_PERMISSION_REQUEST' },
        ],
      },
      {
        ...template,
        name: 'media',
        components: [
          { type: 'HEADER', format: 'IMAGE' },
          { type: 'CALL_PERMISSION_REQUEST' },
        ],
      },
    ]);
    expect(await prepareWhatsAppCall({ waId }, deps)).toMatchObject({
      state: 'template_required',
      ready: false,
      templates: [],
    });
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('returns choices instead of sending an ambiguous template', async () => {
    const deps = dependencies();
    deps.windowOpen.mockResolvedValue(false);
    deps.templates.mockResolvedValue([
      { ...template, name: 'sales_call' },
      { ...template, name: 'service_call' },
    ]);
    const result = await prepareWhatsAppCall({ waId }, deps);
    expect(result.state).toBe('template_required');
    expect(result.templates).toHaveLength(2);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('does not request again when Meta denies another permission request', async () => {
    const deps = dependencies({
      ...pending,
      actions: [
        {
          action_name: 'send_call_permission_request',
          can_perform_action: false,
        },
      ],
    });
    expect(await prepareWhatsAppCall({ waId }, deps)).toMatchObject({
      state: 'permission_pending',
      ready: false,
      canRequestPermission: false,
    });
    expect(deps.windowOpen).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('does not send a permission request to evade a start-call limit', async () => {
    const deps = dependencies({
      ...callable,
      actions: [
        { action_name: 'start_call', can_perform_action: false },
        {
          action_name: 'send_call_permission_request',
          can_perform_action: true,
        },
      ],
    });
    expect(await prepareWhatsAppCall({ waId }, deps)).toMatchObject({
      state: 'call_limited',
      ready: false,
    });
    expect(deps.windowOpen).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it('rechecks callability before mutating if approval arrives during preparation', async () => {
    const deps = dependencies();
    deps.readPermission
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(callable);
    expect(await prepareWhatsAppCall({ waId }, deps)).toMatchObject({
      state: 'ready',
      ready: true,
    });
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.windowOpen).not.toHaveBeenCalled();
  });

  it('fails without sending if fresh permission lookup fails', async () => {
    const deps = dependencies();
    deps.readPermission.mockRejectedValue(new Error('provider unavailable'));
    await expect(prepareWhatsAppCall({ waId }, deps)).rejects.toThrow(
      'provider unavailable',
    );
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe('read-only call preparation state', () => {
  it('returns the latest expiry among exhausted provider limits without inventing a fixed quota', () => {
    expect(
      callPreparationState(
        {
          ...pending,
          actions: [
            {
              action_name: 'send_call_permission_request',
              can_perform_action: false,
              limits: [
                {
                  max_allowed: 1,
                  current_usage: 1,
                  limit_expiration_time: 200,
                },
                {
                  max_allowed: 2,
                  current_usage: 2,
                  limit_expiration_time: 300,
                },
                {
                  max_allowed: 10,
                  current_usage: 1,
                  limit_expiration_time: 400,
                },
              ],
            },
          ],
        },
        100,
      ),
    ).toMatchObject({
      state: 'permission_pending',
      ready: false,
      retryAt: 300,
    });
  });

  it('uses call-limit expiry when Meta reports usable permission but refuses dialing', () => {
    expect(
      callPreparationState(
        {
          ...callable,
          actions: [
            {
              action_name: 'start_call',
              can_perform_action: false,
              limits: [
                {
                  max_allowed: 100,
                  current_usage: 100,
                  limit_expiration_time: 600,
                },
              ],
            },
          ],
        },
        100,
      ),
    ).toMatchObject({ state: 'call_limited', ready: false, retryAt: 600 });
  });

  it.each(['no_permission', 'denied', 'revoked', 'unknown'])(
    'rejects contradictory start_call authorization for %s',
    (status) => {
      expect(
        callPreparationState({ ...callable, permission: { status } }).ready,
      ).toBe(false);
    },
  );

  it('rejects expired temporary permission even when start_call is true', () => {
    expect(
      callPreparationState(
        {
          ...callable,
          permission: { status: 'temporary', expiration_time: 99 },
        },
        100,
      ).ready,
    ).toBe(false);
  });

  it('does not treat missing or malformed provider actions as authorization', () => {
    for (const actions of [
      undefined,
      null,
      {},
      [null],
      [{ action_name: 'start_call', can_perform_action: 'true' }],
    ]) {
      const result = callPreparationState({
        ...callable,
        actions,
      } as unknown as MetaCallPermission);
      expect(result.ready).toBe(false);
      expect(result.canRequestPermission).toBe(false);
    }
  });
});

describe('permission request coalescing', () => {
  const requested: CallPreparation = {
    state: 'permission_requested',
    ready: false,
    canRequestPermission: false,
    message: 'Waiting for the customer.',
  };

  it('coalesces concurrent repeated taps for the same tenant, number, and customer', async () => {
    const once = createCallPermissionRequestGuard();
    const deps = dependencies();
    deps.once = (work) => once('org:connection:customer', work);
    const results = await Promise.all([
      prepareWhatsAppCall({ waId }, deps),
      prepareWhatsAppCall({ waId }, deps),
      prepareWhatsAppCall({ waId }, deps),
    ]);
    expect(
      results.every(
        (result) => result.state === 'permission_requested' && !result.ready,
      ),
    ).toBe(true);
    expect(deps.send).toHaveBeenCalledOnce();
    await prepareWhatsAppCall({ waId }, deps);
    expect(deps.send).toHaveBeenCalledOnce();
    // A subsequent fresh provider grant takes precedence over the local send
    // cache, but still never begins a call inside this helper.
    deps.readPermission.mockResolvedValue(callable);
    expect(await prepareWhatsAppCall({ waId }, deps)).toMatchObject({
      state: 'ready',
      ready: true,
    });
  });

  it('keeps recipient and organization scopes independent', async () => {
    const once = createCallPermissionRequestGuard();
    const work = vi.fn(async () => requested);
    await Promise.all([
      once('org1:number1:user1', work),
      once('org2:number1:user1', work),
      once('org1:number2:user1', work),
      once('org1:number1:user2', work),
    ]);
    expect(work).toHaveBeenCalledTimes(4);
  });

  it('never caches a ready result or a template selection failure', async () => {
    const once = createCallPermissionRequestGuard();
    const work = vi.fn(async (): Promise<CallPreparation> => ({
      ...requested,
      state: 'ready',
      ready: true,
    }));
    await once('scope', work);
    work.mockResolvedValue({ ...requested, state: 'template_required' });
    await once('scope', work);
    work.mockResolvedValue(requested);
    await once('scope', work);
    expect(work).toHaveBeenCalledTimes(3);
  });

  it('does not automatically repeat a possibly accepted send after a network failure', async () => {
    let now = 0;
    const once = createCallPermissionRequestGuard(() => now);
    const work = vi.fn(async (): Promise<CallPreparation> => {
      throw new Error('connection interrupted');
    });
    await expect(once('scope', work)).rejects.toThrow('connection interrupted');
    await expect(once('scope', work)).rejects.toThrow('connection interrupted');
    expect(work).toHaveBeenCalledOnce();
    now = 60_001;
    work.mockResolvedValue(requested);
    await expect(once('scope', work)).resolves.toEqual(requested);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('allows a new fresh checked attempt after the short request cooldown expires', async () => {
    let now = 0;
    const once = createCallPermissionRequestGuard(() => now);
    const work = vi.fn(async () => requested);
    await once('scope', work);
    now = 59_999;
    await once('scope', work);
    expect(work).toHaveBeenCalledOnce();
    now = 60_000;
    await once('scope', work);
    expect(work).toHaveBeenCalledTimes(2);
  });
});
