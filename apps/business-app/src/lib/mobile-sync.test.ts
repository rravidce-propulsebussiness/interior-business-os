import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/mobile/sync/route';
const db = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  rpc: vi.fn(),
  commit: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  can: vi.fn(),
  conditions: vi.fn(),
}));
vi.mock('../app/dashboard/quotations/[id]/conditions/route', () => ({
  POST: db.conditions,
}));
vi.mock('@business-os/database/quotations', () => ({
  createQuotationRepository: () => ({ commit: db.commit }),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    organizationId: 'org',
    userId: 'user',
    entitlements: ['projects', 'quotation', 'crm'],
  }),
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
    { label: 'Quotations' },
    { label: 'Settings' },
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
it('delivers a long quotation section through the existing versioned conditions validator', async () => {
  const conditions = {
    kind: 'terms',
    customerNotes: 'saved text '.repeat(900),
    internalNotes: 'private text '.repeat(700),
  };
  db.conditions.mockResolvedValue(Response.json({ id }));
  const payload = JSON.stringify({ version: 8, conditions });
  expect(
    (
      await send({
        kind: 'cmd_quote',
        section: 'Quotations',
        version: 0,
        fields: { payload },
      })
    ).status,
  ).toBe(200);
  expect(db.conditions).toHaveBeenCalledOnce();
  const [request, route] = db.conditions.mock.calls[0]!;
  expect(request.headers.get('x-mobile-revision')).toBe('8');
  expect(await request.json()).toEqual(conditions);
  expect(await route.params).toEqual({ id });
  expect(db.commit).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
  db.conditions.mockResolvedValue(Response.json({}, { status: 409 }));
  expect(
    (
      await send({
        kind: 'cmd_quote',
        section: 'Quotations',
        version: 0,
        fields: { payload },
      })
    ).status,
  ).toBe(409);
});
it('does not extend other field limits or accept arbitrary oversized quote fields', async () => {
  expect(
    (await send({ fields: { ...fields, notes: 'x'.repeat(10001) } })).status,
  ).toBe(400);
  expect(
    (
      await send({
        kind: 'cmd_quote',
        section: 'Quotations',
        version: 0,
        fields: { notes: 'x'.repeat(10001) },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send({
        kind: 'cmd_quote',
        section: 'Quotations',
        version: 0,
        fields: { payload: 'x'.repeat(300001) },
      })
    ).status,
  ).toBe(400);
  expect(db.conditions).not.toHaveBeenCalled();
  expect(db.commit).not.toHaveBeenCalled();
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
it('edits quote notes without accepting a replacement discount or payment plan', async () => {
  const proposal = {
    valid_until: '2027-02-01',
    customer_notes: 'Changed',
    internal_notes: '',
  };
  const row = {
    ...proposal,
    customer_notes: 'Old',
    discount: { kind: 'none', value: '0' },
    terms: 'preserved payment schedule',
    version: 3,
    status: 'draft',
  };
  db.maybeSingle.mockResolvedValue({ data: row });
  db.commit.mockResolvedValue(id);
  const patch = {
    section: 'Quotations',
    kind: 'quotation_revisions',
    fields: proposal,
  };
  expect((await send(patch)).status).toBe(200);
  expect(db.commit).toHaveBeenCalledWith('org', {
    action: 'edit_revision',
    revision_id: id,
    version: 3,
    discount: row.discount,
    terms: row.terms,
    ...proposal,
  });
  expect(
    (await send({ ...patch, fields: { ...proposal, terms: 'replace' } }))
      .status,
  ).toBe(422);
  db.maybeSingle.mockResolvedValue({ data: { ...row, status: 'issued' } });
  expect((await send(patch)).status).toBe(403);
  expect(db.commit).toHaveBeenCalledTimes(1);
});
it('saves a draft via the invoice service while preserving linked rates and tax references', async () => {
  const header = {
    id,
    version: 3,
    contract_id: id,
    status: 'draft',
    invoice_type: 'proforma',
    issue_date: '2026-12-19',
    due_date: null,
    tax_mode: 'exclusive',
    tax_application: 'line',
    tax_code_id: null,
    notes: '',
    terms: '',
    billing_state: '',
    place_of_supply: '',
  };
  const item = {
    source_type: 'manual',
    source_id: null,
    description: 'Tile',
    quantity: '1',
    unit: 'ft',
    unit_rate: '60',
    discount: '0',
    tax_code_id: id,
    hsn_sac: '1234',
  };
  const fixed = {
    ...item,
    source_type: 'milestone',
    source_id: id,
    description: 'Stage',
  };
  db.maybeSingle.mockResolvedValue({ data: header });
  db.order.mockReturnThis();
  db.limit.mockResolvedValue({ data: [item, fixed] });
  const values = {
    issue_date: header.issue_date,
    due_date: '',
    place_of_supply: '',
    billing_state: '',
    notes: '',
    terms: '',
    line_1_description: 'Tile',
    line_1_quantity: '5',
    line_1_unit: 'ft',
    line_1_unit_rate: '60',
    line_1_discount: '0',
    line_2_description: 'Stage',
  };
  const patch = { section: 'Finance', kind: 'invoices', fields: values };
  expect((await send(patch)).status).toBe(200);
  expect(db.rpc.mock.calls[0]?.[0]).toBe('invoice_save');
  expect(db.rpc.mock.calls[0]?.[1].p_input.items).toEqual([
    { ...item, quantity: '5' },
    fixed,
  ]);
  for (const fields of [
    { ...values, line_2_unit_rate: '0' },
    { ...values, line_1_unit_rate: '-100' },
    { ...values, due_date: '2026-01-01' },
  ])
    expect((await send({ ...patch, fields })).status).toBe(422);
  db.maybeSingle.mockResolvedValue({ data: { ...header, status: 'issued' } });
  expect((await send(patch)).status).toBe(403);
  expect(db.rpc).toHaveBeenCalledTimes(1);
});
it('keeps dimensions, machining and omitted panels intact when changing laminate and quantity', async () => {
  const panel = {
    item: 'Wardrobe',
    panel: 'Side',
    quantity: 1,
    innerLaminate: 'A',
    outerLaminate: 'B',
    matchLaminateSides: false,
    length: 2000,
    width: 520,
    material: 'Ply',
    machining: [{ operation: 'drill' }],
  };
  const document = {
    projectName: 'Room',
    customerName: 'Client',
    contactPhone: '',
    projectCode: '',
    siteAddress: '',
    panels: [panel],
  };
  db.maybeSingle.mockResolvedValue({
    data: { title: 'Room', version: 3, document },
  });
  const patch = {
    section: 'Interior BOQ',
    kind: 'interior_cutlist_projects',
    fields: {
      title: 'Room',
      customer_name: 'Client',
      contact_phone: '',
      project_code: '',
      site_address: '',
      panel_1_item: 'Wardrobe',
      panel_1_panel: 'Side',
      panel_1_quantity: '3',
      panel_1_inner_laminate: 'A',
      panel_1_outer_laminate: 'C',
    },
  };
  expect((await send(patch)).status).toBe(200);
  expect(db.update.mock.calls[0]?.[0].document.panels).toEqual([
    { ...panel, outerLaminate: 'C', quantity: 3 },
  ]);
  expect(
    (
      await send({
        ...patch,
        fields: { ...patch.fields, panel_1_quantity: '0' },
      })
    ).status,
  ).toBe(422);
  expect(
    (await send({ ...patch, fields: { ...patch.fields, panel_1_length: '1' } }))
      .status,
  ).toBe(422);
});

it('updates a project city without removing the rest of its address', async () => {
  const site_address = {
    line1: 'Plot 8',
    line2: 'Phase 1',
    city: 'Old city',
    region: 'Telangana',
    postal_code: '500001',
    country_code: 'IN',
  };
  const row = { name: 'Site', notes: 'Visit', site_address, version: 3 };
  const patch = {
    section: 'Projects',
    kind: 'projects',
    fields: {
      name: 'Site',
      notes: 'Visit',
      site_address: 'Plot 8',
      city: 'Hyderabad',
      region: 'Telangana',
    },
  };
  db.maybeSingle.mockResolvedValue({ data: row });
  expect((await send(patch)).status).toBe(200);
  const merged = { ...site_address, city: 'Hyderabad' };
  expect(db.rpc).toHaveBeenCalledWith('save_commercial_entity', {
    p_organization_id: 'org',
    p_entity: 'projects',
    p_input: { id, version: 3, site_address: merged },
  });
  db.maybeSingle.mockResolvedValue({
    data: { ...row, version: 4, site_address: merged },
  });
  expect((await send(patch)).status).toBe(200);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  const conflicting = {
    ...patch,
    fields: { ...patch.fields, notes: 'Another change' },
  };
  expect((await send(conflicting)).status).toBe(409);
});
