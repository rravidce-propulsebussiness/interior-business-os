import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/mobile/workspace/route';
import { POST } from '../app/api/whatsapp/messages/route';
const state = vi.hoisted(() => ({
  context: vi.fn(),
  nav: vi.fn(),
  access: vi.fn(),
  from: vi.fn(),
  eq: vi.fn(),
  getConnection: vi.fn(),
}));
vi.mock('@business-os/auth', () => ({ canAccess: () => true }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: state.context,
  serverServices: async () => ({ client: { from: state.from } }),
}));
vi.mock('../app/dashboard/owner-workspace-navigation', () => ({
  ownerWorkspaceNavigation: state.nav,
}));
vi.mock('@business-os/database/marketplace', () => ({}));
vi.mock('../app/dashboard/employees/service', () => ({}));
vi.mock('@business-os/database/server', () => ({}));
vi.mock('@/lib/whatsapp-access', () => ({ whatsappAccess: state.access }));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: { 'Cache-Control': 'private, no-store' },
  validSameOrigin: () => true,
  whatsappContext: async () => ({ organizationId: 'org', userId: 'user' }),
  getConnection: state.getConnection,
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: () => ({ status: 500, body: {} }),
}));
vi.mock('@/lib/whatsapp-rich-messages', () => ({
  buttonsSchema: {},
  contactCardSchema: {},
  locationSchema: {},
}));
beforeEach(() => {
  vi.clearAllMocks();
  state.nav.mockReturnValue([{ label: 'Leads', href: '/dashboard/crm/leads' }]);
  state.context.mockResolvedValue({ organizationId: 'org', userId: 'user' });
  state.from.mockReturnValue({
    select() {
      return this;
    },
    eq: state.eq.mockReturnThis(),
    order() {
      return this;
    },
    maybeSingle: async () => ({ data: { name: 'Company' } }),
    limit: async () => ({
      data: [{ name: 'A', phone: '123', secret: 'hidden' }],
    }),
  });
});
it('rejects absent membership before querying business records', async () => {
  state.context.mockResolvedValue(null);
  expect((await GET()).status).toBe(403);
  expect(state.from).not.toHaveBeenCalled();
});
it('uses only accessible modules, tenant filters and display fields', async () => {
  const r = await GET();
  expect(r.headers.get('cache-control')).toContain('no-store');
  const data = await r.json();
  expect(data.scope).toBe('user:org');
  expect(data.records.Leads).toEqual([{ title: 'A', detail: '123' }]);
  expect(state.from.mock.calls.map((c) => c[0])).toEqual([
    'organizations',
    'mobile_workspace_drafts',
    'leads',
  ]);
  expect(state.eq).toHaveBeenCalledWith('organization_id', 'org');
});
it.each(['other:org', 'user:other', ''])(
  'blocks a mismatched queued sender %s before delivery',
  async (scope) => {
    const r = await POST(
      new Request('https://example.test/api/whatsapp/messages', {
        method: 'POST',
        headers: { 'X-Workspace-Scope': scope },
        body: JSON.stringify({
          messageType: 'text',
          body: 'Hello',
          to: '+15555550100',
        }),
      }),
    );
    expect(r.status).toBe(403);
    expect(state.getConnection).not.toHaveBeenCalled();
  },
);

it('only synchronizes an employee’s assigned business number', async () => {
  state.nav.mockReturnValue([
    { label: 'WhatsApp', href: '/dashboard/whatsapp' },
  ]);
  state.access.mockResolvedValue({ manager: false, line: 'assigned' });
  expect((await GET()).status).toBe(200);
  expect(state.access).toHaveBeenCalledWith('org');
  expect(state.eq).toHaveBeenCalledWith('id', 'assigned');
});
it('does not request any connections for an unassigned employee', async () => {
  state.nav.mockReturnValue([
    { label: 'WhatsApp', href: '/dashboard/whatsapp' },
  ]);
  state.access.mockResolvedValue({ manager: false, line: null });
  const result = await (await GET()).json();
  expect(result.records.WhatsApp).toEqual([]);
  expect(state.from).not.toHaveBeenCalledWith('whatsapp_business_connections');
});
