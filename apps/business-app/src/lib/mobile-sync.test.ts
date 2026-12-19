import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/mobile/sync/route';
const db = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  rpc: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  can: vi.fn(),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({ organizationId: 'org', userId: 'user' }),
  serverServices: async () => ({ client: db }),
}));
vi.mock('@business-os/auth', () => ({ canAccess: db.can }));
vi.mock('@/lib/whatsapp-cloud', () => ({
  validSameOrigin: (r: Request) => r.headers.has('origin'),
  privateHeaders: { 'cache-control': 'private, no-store' },
}));
vi.mock('../app/dashboard/owner-workspace-navigation', () => ({
  ownerWorkspaceNavigation: () => [
    { label: 'Leads' },
    { label: 'Finance' },
    { label: 'Projects' },
    { label: 'Interior BOQ' },
    { label: 'Website Studio' },
  ],
}));
const id = '214dda3f-28d3-4330-beb8-286276012067';
const fields = { name: 'Client', phone: '123', location: 'City', notes: 'New' };
const base = {
  scope: 'user:org',
  id,
  version: 3,
  section: 'Leads',
  kind: 'leads',
  fields,
};
const send = (patch: object = {}, origin = true) =>
  POST(
    new Request('https://example.test/api/mobile/sync', {
      method: 'POST',
      headers: origin ? { origin: 'https://example.test' } : {},
      body: JSON.stringify({ ...base, ...patch }),
    }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  for (const fn of [db.from, db.select, db.eq, db.update, db.insert])
    fn.mockReturnThis();
  db.can.mockReturnValue(true);
  db.rpc.mockResolvedValue({ data: id });
  db.maybeSingle.mockResolvedValue({
    data: { ...fields, notes: 'Old', version: 3 },
  });
});
it('writes only changed permitted fields with a version guard', async () => {
  expect((await send()).status).toBe(200);
  expect(db.rpc).toHaveBeenCalledWith('crm_save', {
    p_entity: 'leads',
    p_organization_id: 'org',
    p_input: { id, version: 3, notes: 'New' },
  });
});
it('rejects the wrong account, missing origin, forbidden module and extra fields', async () => {
  for (const patch of [
    { scope: 'a:org' },
    { scope: 'user:b' },
    { section: 'Settings' },
    { kind: 'invoices' },
    { fields: { ...fields, status: 'approved' } },
  ])
    expect((await send(patch)).ok).toBe(false);
  expect((await send({}, false)).status).toBe(403);
  db.can.mockReturnValue(false);
  expect((await send()).status).toBe(403);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('retains stale edits for review and treats an identical replay as successful', async () => {
  expect((await send({ version: 2 })).status).toBe(409);
  db.maybeSingle.mockResolvedValue({ data: { ...fields, version: 4 } });
  expect((await send()).status).toBe(200);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('surfaces a race detected inside the database', async () => {
  db.rpc.mockResolvedValue({ error: { code: '40001' } });
  expect((await send()).status).toBe(409);
});
it('keeps finance drafts separate from posted transactions', async () => {
  db.maybeSingle
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { version: 1 } });
  const draft = {
    kind: 'draft',
    section: 'Finance',
    version: 0,
    fields: { Description: 'Cement', Amount: '500', Date: '', Reference: '' },
  };
  expect((await send(draft)).status).toBe(200);
  expect(db.insert).toHaveBeenCalledWith({
    organization_id: 'org',
    user_id: 'user',
    module: 'Finance',
    id,
    fields: draft.fields,
  });
  expect(db.rpc).not.toHaveBeenCalled();
});
it('renames a cutlist without erasing its units', async () => {
  db.maybeSingle
    .mockResolvedValueOnce({
      data: { title: 'Old', version: 3, document: { units: [1] } },
    })
    .mockResolvedValueOnce({ data: { id } });
  expect(
    (
      await send({
        kind: 'interior_cutlist_projects',
        section: 'Interior BOQ',
        fields: { title: 'New' },
      })
    ).status,
  ).toBe(200);
  expect(db.update).toHaveBeenCalledWith({
    title: 'New',
    version: 4,
    document: { units: [1], projectName: 'New' },
  });
  expect(db.eq).toHaveBeenCalledWith('version', 3);
});
it('preserves website settings without publishing a site', async () => {
  const settings = {
    name: 'Home',
    description: 'Before',
    phone: '',
    email: '',
    address: '',
  };
  db.rpc
    .mockResolvedValueOnce({
      data: {
        version: 3,
        status: 'published',
        document: { settings: { ...settings, locale: 'en', noindex: true } },
      },
    })
    .mockResolvedValueOnce({ data: 4 });
  expect(
    (
      await send({
        section: 'Website Studio',
        kind: 'websites',
        fields: { ...settings, description: 'After' },
      })
    ).status,
  ).toBe(200);
  expect(db.rpc.mock.calls.map((c) => c[0])).toEqual([
    'website_read',
    'website_save',
  ]);
  expect(db.rpc.mock.calls[1]?.[1].p_value).toEqual({
    ...settings,
    locale: 'en',
    noindex: true,
    description: 'After',
  });
});
