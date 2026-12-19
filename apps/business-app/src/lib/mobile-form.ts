// The installed Android app provides this bridge only to the top-level website.
// A normal browser and an online phone keep using the existing Server Action.
type Edit = {
  kind: string;
  record: string;
  version: number;
  patch: Record<string, string>;
};
type Reply = { queued: boolean; reason?: string };
declare global {
  interface Window {
    businessPhoneEdit?: (change: Edit) => Promise<Reply> | null;
    businessPhoneOffline?: () => boolean;
  }
}

const fields: Record<string, Record<string, string>> = {
  leads: { name: 'name', phone: 'phone', location: 'location', notes: 'notes' },
  organization_quotation_settings: {
    prefix: 'prefix',
    validity_days: 'validity_days',
    default_customer_notes: 'default_customer_notes',
  },
  customers: {
    display_name: 'display_name',
    legal_name: 'legal_name',
    phone: 'phone',
    email: 'email',
    notes: 'notes',
  },
  customer_contacts: {
    name: 'name',
    role: 'role',
    phone: 'phone',
    email: 'email',
  },
  project_areas: { name: 'name', notes: 'notes' },
  projects: {
    name: 'name',
    'site_address.line1': 'site_address',
    'site_address.city': 'city',
    'site_address.region': 'region',
    notes: 'notes',
  },
};

export function phonePatch(
  kind: string,
  dirty: unknown,
  values: Record<string, unknown>,
) {
  if (!Object.hasOwn(fields, kind)) return null;
  const patch: Record<string, string> = {};
  function walk(changes: unknown, data: unknown, prefix: string): boolean {
    if (changes === false || changes == null) return true;
    if (changes === true) {
      if (prefix === 'validity_days' && typeof data === 'number')
        data = String(data);
      const keys = fields[kind]!;
      if (!Object.hasOwn(keys, prefix) || typeof data !== 'string')
        return false;
      patch[keys[prefix]!] = data;
      return true;
    }
    if (typeof changes !== 'object' || !data || typeof data !== 'object')
      return false;
    return Object.entries(changes).every(([key, child]) =>
      walk(
        child,
        (data as Record<string, unknown>)[key],
        prefix ? prefix + '.' + key : key,
      ),
    );
  }
  return walk(dirty, values, '') && Object.keys(patch).length ? patch : null;
}

export function saveOnPhone(
  kind: string,
  initial: Record<string, unknown>,
  dirty: unknown,
  values: Record<string, unknown>,
): Promise<string> | null {
  if (!window.businessPhoneOffline?.() || !window.businessPhoneEdit)
    return null;
  const patch = phonePatch(kind, dirty, values);
  if (
    !patch ||
    typeof initial.id !== 'string' ||
    typeof initial.version !== 'number'
  )
    return Promise.resolve(
      'Connect to save these fields. Your changes are still in the form.',
    );
  const request = window.businessPhoneEdit({
    kind,
    record: initial.id,
    version: initial.version,
    patch,
  });
  if (!request) return null;
  return request.then(({ queued, reason }) => {
    if (queued) return 'Saved on this phone. Sync will start when connected.';
    if (reason === 'pending')
      return 'Pending. Long-press a blank area to review saved changes.';
    if (reason === 'unknown')
      return 'Save unconfirmed. Check pending changes before trying again.';
    return 'Not saved. Reconnect to reload the latest record and try again.';
  });
}

type Command =
  | 'create_lead'
  | 'log_contact'
  | 'priority'
  | 'follow_up'
  | 'appointment'
  | 'task'
  | 'snag'
  | 'stock';

// Callers can fall through to their existing online action only when this
// returns null. A missing acknowledgement must never trigger a second POST.
export function queueOnPhone(
  command: Command,
  input: unknown,
  requestId?: string,
  onQueued?: () => void,
) {
  if (!window.businessPhoneOffline?.() || !window.businessPhoneEdit)
    return null;
  const payload = JSON.stringify(input);
  if (!payload || payload.length > 10000)
    return Promise.resolve('Connect to save this larger form.');
  const request = window.businessPhoneEdit({
    kind: 'cmd_' + command,
    record: requestId ?? crypto.randomUUID(),
    version: 0,
    patch: { payload },
  });
  if (!request) return null;
  return request.then(({ queued, reason }) => {
    if (queued) {
      onQueued?.();
      return 'Saved on phone. Pending sync and server approval.';
    }
    if (reason === 'pending') return 'This change is already pending.';
    if (reason === 'unknown')
      return 'Check pending changes before submitting again.';
    return 'Not saved. Connect and refresh your access before retrying.';
  });
}
