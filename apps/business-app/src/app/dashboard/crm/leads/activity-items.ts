import type { ActivityQueueItem } from './lead-activity-queue';
import { completePages } from '../../../../lib/mobile-pages';
type Lead = {
  id: string;
  name: string;
  lead_number?: string | null;
  phone?: string | null;
  phone_normalized?: string | null;
};
type RecordRow = Record<string, unknown>;
export function activityItem(
  row: RecordRow,
  kind: 'visit' | 'followup',
  lead: Lead,
): ActivityQueueItem {
  const appointment =
    typeof row.scheduled_at === 'string'
      ? row.scheduled_at
      : typeof row.due_at === 'string'
        ? row.due_at
        : '';
  const note =
    typeof row.notes === 'string'
      ? row.notes
      : typeof row.note === 'string'
        ? row.note
        : '';
  const address =
    kind === 'visit' &&
    row.site_address &&
    typeof row.site_address === 'object' &&
    !Array.isArray(row.site_address) &&
    'line1' in row.site_address &&
    typeof row.site_address.line1 === 'string'
      ? row.site_address.line1
      : '';
  const label =
    kind === 'visit'
      ? 'Site visit'
      : typeof row.followup_type === 'string' && row.followup_type === 'meeting'
        ? 'Office visit / meeting'
        : 'Follow-up call';
  return {
    id: String(row.id),
    leadId: lead.id,
    name: lead.name,
    leadNumber: lead.lead_number ?? '',
    phone: lead.phone_normalized || lead.phone || '',
    version: typeof row.version === 'number' ? row.version : 1,
    kind,
    label,
    status: typeof row.status === 'string' ? row.status : '',
    date: appointment,
    notes: address ? address + (note ? ' · ' + note : '') : note,
  } satisfies ActivityQueueItem;
}
export async function mobileLeadActivities(
  leads: Lead[],
  search: (
    entity: 'lead_followups' | 'site_visits',
    status: string,
    page: number,
  ) => Promise<{ rows: RecordRow[]; total: number }>,
) {
  const people = new Map(leads.map((lead) => [lead.id, lead]));
  const items: (ActivityQueueItem & { meeting: boolean })[] = [];
  for (const [entity, status] of [
    ['lead_followups', 'pending'],
    ['site_visits', 'scheduled'],
    ['site_visits', 'rescheduled'],
  ] as const) {
    const rows = await completePages<RecordRow>(async (page) => ({
      ...(await search(entity, status, page)),
      page,
    }));
    for (const row of rows) {
      if (typeof row.lead_id !== 'string' || row.status !== status)
        throw Error('Invalid scheduled activity');
      const lead = people.get(row.lead_id);
      if (!lead) continue;
      const item = activityItem(
        row,
        entity === 'site_visits' ? 'visit' : 'followup',
        lead,
      );
      if (!Number.isFinite(Date.parse(item.date)))
        throw Error('Invalid appointment date');
      items.push({
        ...item,
        meeting: entity === 'lead_followups' && row.followup_type === 'meeting',
      });
    }
  }
  if (
    items.length > 5000 ||
    new Set(items.map((row) => row.kind + ':' + row.id)).size !== items.length
  )
    throw Error('Scheduled activities changed during sync');
  return items.sort(
    (a, b) =>
      Date.parse(a.date) - Date.parse(b.date) || a.id.localeCompare(b.id),
  );
}
