import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/mobile/sync/route';

const state = vi.hoisted(() => ({
  permitted: vi.fn(),
  lead: vi.fn(),
  site: vi.fn(),
}));
vi.mock('@business-os/auth', () => ({ canAccess: state.permitted }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    organizationId: 'org',
    userId: 'user',
    entitlements: ['projects', 'purchasing'],
  }),
}));
vi.mock('../app/dashboard/owner-workspace-navigation', () => ({
  ownerWorkspaceNavigation: () => [{ label: 'Leads' }, { label: 'Projects' }],
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: { 'Cache-Control': 'no-store' },
  validSameOrigin: () => true,
}));
vi.mock('@business-os/database/quotations', () => ({}));
vi.mock('../app/dashboard/crm/leads/quick-add-action', () => ({
  createQuickLead: state.lead,
}));
vi.mock('../app/dashboard/crm/leads/lead-update-actions', () => ({
  logLeadUpdate: state.lead,
  scheduleLeadFollowUp: state.lead,
  changeLeadPriority: state.lead,
}));
vi.mock('../app/dashboard/crm/leads/lead-activity-actions', () => ({
  scheduleLeadActivity: state.lead,
}));
vi.mock('../app/dashboard/operations/actions', () => ({
  siteCommand: state.site,
}));
const id = '214dda3f-28d3-4330-beb8-286276012067';
const send = (kind: string, payload: object, extra: object = {}) =>
  POST(
    new Request('https://example.test/api/mobile/sync', {
      method: 'POST',
      body: JSON.stringify({
        scope: 'user:org',
        section: 'Leads',
        version: 0,
        kind,
        id,
        fields: { payload: JSON.stringify(payload) },
        ...extra,
      }),
    }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  state.permitted.mockReturnValue(true);
  state.lead.mockResolvedValue({ ok: true });
  state.site.mockResolvedValue({ saved: true });
});
it.each([
  'cmd_create_lead',
  'cmd_priority',
  'cmd_appointment',
  'cmd_log_contact',
  'cmd_follow_up',
])('routes %s through the existing authorized action', async (kind) => {
  const payload = { leadId: id };
  expect((await send(kind, payload)).status).toBe(200);
  expect(state.lead).toHaveBeenCalledExactlyOnceWith(payload);
});
it.each(['snag', 'task', 'stock'])('checks the %s operation', async (kind) => {
  const payload = { kind, idempotency_key: id };
  const response = await send('cmd_' + kind, payload, { section: 'Projects' });
  expect(response.status).toBe(200);
  expect(state.site).toHaveBeenCalledExactlyOnceWith(payload);
});
it('rechecks scope, grants, command type and stock identity', async () => {
  const project = { section: 'Projects' };
  for (const fields of [
    { scope: 'someone:org' },
    { scope: 'user:other' },
    { version: 1 },
    project,
  ]) {
    expect((await send('cmd_create_lead', {}, fields)).status).toBe(403);
  }
  expect((await send('cmd_publish', {})).status).toBe(403);
  for (const kind of ['task', 'stock']) {
    const response = await send('cmd_stock', { kind }, project);
    expect(response.status).toBe(422);
  }
  state.permitted.mockReturnValue(false);
  expect((await send('cmd_priority', {})).status).toBe(403);
  expect(state.site).not.toHaveBeenCalled();
  expect(state.lead).not.toHaveBeenCalled();
});
it('never acknowledges rejected work', async () => {
  state.lead.mockResolvedValue({ ok: false });
  const response = await send('cmd_create_lead', {});
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ saved: false });
});
