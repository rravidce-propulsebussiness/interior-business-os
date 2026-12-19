import {
  canStartWhatsAppCall,
  customerGrantedCalling,
  metaCallActionAllowed,
  type MetaCallPermission,
} from './whatsapp-calling-permission';
import {
  callPermissionMessage,
  isFixedCallPermissionTemplate,
  selectCallPermissionTemplate,
  type CallPermissionTemplate,
} from './whatsapp-calling-config';

export type CallPreparation = {
  state:
    | 'ready'
    | 'permission_requested'
    | 'permission_pending'
    | 'template_required'
    | 'call_limited';
  ready: boolean;
  message: string;
  canRequestPermission: boolean;
  retryAt?: number;
  templates?: Array<{ name: string; language: string }>;
  success?: boolean;
  messageId?: string;
  mode?: 'interactive' | 'template';
  logged?: boolean;
};

function retryAt(
  permission: MetaCallPermission,
  action: 'start_call' | 'send_call_permission_request',
  now: number,
) {
  const entry = Array.isArray(permission.actions)
    ? permission.actions.find((item) => item?.action_name === action)
    : undefined;
  if (!Array.isArray(entry?.limits)) return undefined;
  const expirations = entry.limits.flatMap((limit) => {
    if (!limit) return [];
    const expiration = limit.limit_expiration_time;
    return typeof limit.current_usage === 'number' &&
      typeof limit.max_allowed === 'number' &&
      limit.current_usage >= limit.max_allowed &&
      typeof expiration === 'number' &&
      Number.isSafeInteger(expiration) &&
      expiration > now
      ? [expiration]
      : [];
  });
  return expirations.length ? Math.max(...expirations) : undefined;
}

/** Use only a fresh Meta read. This state never records or invents consent. */
export function callPreparationState(
  permission: MetaCallPermission,
  now = Math.floor(Date.now() / 1000),
): CallPreparation {
  const canRequestPermission = metaCallActionAllowed(
    permission,
    'send_call_permission_request',
  );
  if (canStartWhatsAppCall(permission, now)) {
    return {
      state: 'ready',
      ready: true,
      message: 'Ready to call on WhatsApp.',
      canRequestPermission,
    };
  }
  const limited = customerGrantedCalling(permission, now);
  const next = retryAt(
    permission,
    limited ? 'start_call' : 'send_call_permission_request',
    now,
  );
  return {
    state: limited ? 'call_limited' : 'permission_pending',
    ready: false,
    message: limited
      ? 'Meta is not allowing another call to this customer yet. Check again later.'
      : 'WhatsApp calling permission has not been confirmed yet. The customer can allow calls in WhatsApp.',
    canRequestPermission,
    ...(next === undefined ? {} : { retryAt: next }),
  };
}

type PreparationDependencies = {
  readPermission: () => Promise<MetaCallPermission>;
  windowOpen: () => Promise<boolean>;
  templates: () => Promise<CallPermissionTemplate[]>;
  send: (
    message: NonNullable<ReturnType<typeof callPermissionMessage>>,
    template: CallPermissionTemplate | null,
  ) => Promise<{ messageId: string; logged: boolean }>;
  once: (work: () => Promise<CallPreparation>) => Promise<CallPreparation>;
};

/** An explicit Call tap can request permission; polling must use the read-only
 * state function. No SDP or call is created until a subsequent ready result.
 */
export async function prepareWhatsAppCall(
  input: {
    waId: string;
    preferredTemplate?: { name?: string; language?: string };
  },
  dependencies: PreparationDependencies,
): Promise<CallPreparation> {
  const initial = callPreparationState(await dependencies.readPermission());
  if (
    initial.ready ||
    initial.state === 'call_limited' ||
    !initial.canRequestPermission
  )
    return initial;

  return dependencies.once(async () => {
    // Recheck after a concurrent attempt or another agent's permission change.
    const current = callPreparationState(await dependencies.readPermission());
    if (
      current.ready ||
      current.state === 'call_limited' ||
      !current.canRequestPermission
    )
      return current;
    const windowOpen = await dependencies.windowOpen();
    let template: CallPermissionTemplate | null = null;
    if (!windowOpen) {
      const templates = await dependencies.templates();
      template = selectCallPermissionTemplate(
        templates,
        input.preferredTemplate,
      );
      if (!template) {
        return {
          state: 'template_required',
          ready: false,
          canRequestPermission: true,
          message:
            'Choose an approved call-permission template to request a call outside the 24-hour messaging window.',
          templates: templates
            .filter(isFixedCallPermissionTemplate)
            .slice(0, 100)
            .map(({ name, language }) => ({ name, language })),
        };
      }
    }
    const message = callPermissionMessage({
      waId: input.waId,
      windowOpen,
      template,
    });
    if (!message) throw new Error('WHATSAPP_CALL_PERMISSION_TEMPLATE_REQUIRED');
    const sent = await dependencies.send(message, template);
    return {
      state: 'permission_requested',
      ready: false,
      canRequestPermission: false,
      message:
        'Call permission requested on WhatsApp. Waiting for the customer to allow calls.',
      success: true,
      messageId: sent.messageId,
      mode: windowOpen ? 'interactive' : 'template',
      logged: sent.logged,
    };
  });
}

/** Coalesce repeated taps in this process and retain uncertain sends briefly.
 * This never caches ready status or grants permission. Meta's fresh per-user
 * action limits remain authoritative across server instances and restarts.
 */
export function createCallPermissionRequestGuard(now: () => number = Date.now) {
  const attempts = new Map<
    string,
    {
      promise: Promise<CallPreparation>;
      settled: boolean;
      expiresAt: number;
    }
  >();
  return function once(scope: string, work: () => Promise<CallPreparation>) {
    for (const [key, attempt] of attempts) {
      if (attempt.settled && attempt.expiresAt <= now()) attempts.delete(key);
    }
    const existing = attempts.get(scope);
    if (existing) return existing.promise;
    if (attempts.size >= 1000) throw new Error('WHATSAPP_CALL_PERMISSION_BUSY');
    const attempt = {
      promise: Promise.resolve().then(work),
      settled: false,
      expiresAt: 0,
    };
    attempts.set(scope, attempt);
    void attempt.promise.then(
      (result) => {
        attempt.settled = true;
        attempt.expiresAt = now() + 60_000;
        if (result.state !== 'permission_requested') attempts.delete(scope);
      },
      () => {
        // A network failure can happen after Meta accepted a request.
        attempt.settled = true;
        attempt.expiresAt = now() + 60_000;
      },
    );
    return attempt.promise;
  };
}
