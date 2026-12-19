/**
 * WhatsApp Cloud Calling API GET /{phone-number-id}/call_permissions.
 *
 * Meta returns its permission state under "permission", while per-action
 * limits are at the TOP LEVEL under "actions". A messaging opt-in does not
 * grant WhatsApp voice-call permission.
 */
export type MetaCallPermission = {
  permission?: {
    status?: string;
    expiration_time?: number;
  };
  actions?: Array<{
    action_name?: string;
    can_perform_action?: boolean;
    limits?: Array<{
      max_allowed?: number;
      current_usage?: number;
      limit_expiration_time?: number;
    }>;
  }>;
};

export function metaCallActionAllowed(
  data: MetaCallPermission | null | undefined,
  action: 'start_call' | 'send_call_permission_request',
) {
  return (
    Array.isArray(data?.actions) &&
    data.actions.some(
      (entry) =>
        entry?.action_name === action && entry.can_perform_action === true,
    )
  );
}

/** A usable provider state, not proof of explicit recipient consent. Meta's
 * quality-based calling can report "permanent" for its default callable state.
 * Callers must also require Meta's current start_call authorization.
 */
export function customerGrantedCalling(
  data: MetaCallPermission | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const status =
    typeof data?.permission?.status === 'string'
      ? data.permission.status.toLowerCase()
      : undefined;
  if (status === 'permanent' || status === 'granted') return true;
  if (status !== 'temporary') return false;
  const expiration = data?.permission?.expiration_time;
  return (
    expiration === undefined ||
    (typeof expiration === 'number' &&
      Number.isFinite(expiration) &&
      expiration > nowSeconds)
  );
}

export function canStartWhatsAppCall(
  data: MetaCallPermission | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  return (
    customerGrantedCalling(data, nowSeconds) &&
    metaCallActionAllowed(data, 'start_call')
  );
}
