import { expect, it } from 'vitest';
import { mobileLeadActivities } from '../app/dashboard/crm/leads/activity-items';
const lead = {
  id: 'visible',
  name: 'Example',
  phone_normalized: '+910000000000',
};
const row = {
  id: 'call',
  lead_id: 'visible',
  status: 'pending',
  due_at: '2026-12-23T10:00:00Z',
  followup_type: 'meeting',
};
it('pages through authorized appointments and joins only visible leads', async () => {
  const calls = Array.from({ length: 26 }, (_, i) => ({
    ...row,
    id: String(i),
    lead_id: i === 25 ? 'visible' : 'other',
  }));
  const items = await mobileLeadActivities(
    [lead],
    async (entity, status, page) => {
      const all =
        entity === 'lead_followups'
          ? calls
          : status === 'rescheduled'
            ? [
                {
                  ...row,
                  status,
                  scheduled_at: '2026-12-23T09:00:00Z',
                  site_address: { line1: 'Office' },
                  notes: 'Review',
                },
              ]
            : [];
      return { rows: all.slice((page - 1) * 25, page * 25), total: all.length };
    },
  );
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({
    kind: 'visit',
    notes: 'Office · Review',
    phone: lead.phone_normalized,
    meeting: false,
  });
  expect(items[1]).toMatchObject({
    id: '25',
    label: 'Office visit / meeting',
    meeting: true,
  });
});
it('rejects duplicate or malformed appointments instead of reporting an empty queue', async () => {
  await expect(
    mobileLeadActivities([lead], async () => ({ rows: [row, row], total: 2 })),
  ).rejects.toThrow('Invalid register record');
  await expect(
    mobileLeadActivities([lead], async () => ({
      rows: [{ ...row, due_at: null }],
      total: 1,
    })),
  ).rejects.toThrow('Invalid appointment date');
});
