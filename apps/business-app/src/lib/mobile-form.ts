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

// Once the native runtime owns an offline save, never retry it via HTTP.
// A lost reply can mean the transaction has already committed.
async function phoneReply(change: Edit): Promise<Reply> {
  try {
    const result = await window.businessPhoneEdit?.(change);
    if (result && typeof result.queued === 'boolean') return result;
  } catch {
    // Both a synchronous bridge error and a timeout leave the outcome unknown.
  }
  return { queued: false, reason: 'unknown' };
}

const unavailable = 'Phone storage unavailable. Keep this form open and retry.';

export function saveOnPhone(
  kind: string,
  initial: Record<string, unknown>,
  dirty: unknown,
  values: Record<string, unknown>,
): Promise<string> | null {
  if (!window.businessPhoneOffline?.()) return null;
  if (!window.businessPhoneEdit) return Promise.resolve(unavailable);
  const patch = phonePatch(kind, dirty, values);
  if (
    !patch ||
    typeof initial.id !== 'string' ||
    typeof initial.version !== 'number'
  )
    return Promise.resolve(
      'Connect to save these fields. Your changes are still in the form.',
    );
  const request = phoneReply({
    kind,
    record: initial.id,
    version: initial.version,
    patch,
  });
  return request.then(({ queued, reason }) => {
    if (queued) return 'Saved on this phone. Pending sync.';
    if (reason === 'pending')
      return 'Pending. Long-press a blank area to review saved changes.';
    if (reason === 'unknown')
      return 'Save unconfirmed. Check pending changes before trying again.';
    return 'Not saved. Reconnect to reload the latest record and try again.';
  });
}

// Avoid automatically approving, publishing, billing or reversing anything.
export const offlineOperations = [
  'save_inventory_locations',
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
  'save_vendor_execution_profiles',
  'save_inspection_templates',
  'save_handover_templates',
  'milestone_progress',
  'site_note',
  'request_create',
  'inspection_create',
  'inspection_save',
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'handover_create',
  'handover_save',
] as const;

export function queueOperation(action: string, input: unknown) {
  if (!window.businessPhoneOffline?.()) return null;
  const operation = offlineOperations.find((key) => key === action);
  if (!operation) return Promise.resolve('Connect to complete this action.');
  return queueOnPhone(`op_${operation}`, { action, input });
}

type Command =
  | 'clone_quote'
  | 'quote'
  | 'report_add'
  | 'check_add'
  | 'request_materials'
  | `op_${(typeof offlineOperations)[number]}`
  | 'create_lead'
  | 'lead_category'
  | 'log_contact'
  | 'priority'
  | 'follow_up'
  | 'appointment'
  | 'followup_result'
  | 'visit_result'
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
  if (!window.businessPhoneOffline?.()) return null;
  if (!window.businessPhoneEdit) return Promise.resolve(unavailable);
  const payload = JSON.stringify(input);
  if (!payload || payload.length > (command === 'quote' ? 300000 : 10000))
    return Promise.resolve('Connect to save this larger form.');
  const request = phoneReply({
    kind: 'cmd_' + command,
    record: requestId ?? crypto.randomUUID(),
    version: 0,
    patch: { payload },
  });
  return request.then(({ queued, reason }) => {
    if (queued) {
      onQueued?.();
      return 'Saved on phone. Pending sync and server approval.';
    }
    if (reason === 'pending')
      return 'A change is pending. Review it before saving again.';
    if (reason === 'unknown')
      return 'Check pending changes before submitting again.';
    return 'Not saved. Connect and refresh your access before retrying.';
  });
}
