import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/mobile/sync/route';
import { deliverMobileCommand } from './mobile-commands';

const state = vi.hoisted(() => ({
  permitted: vi.fn(),
  read: vi.fn(),
  commit: vi.fn(),
  lead: vi.fn(),
  site: vi.fn(),
  project: vi.fn(),
  operation: vi.fn(),
  quote: vi.fn(),
  category: vi.fn(),
}));
vi.mock('@business-os/auth', () => ({ canAccess: state.permitted }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: async () => ({
    client: {
      from: (table: string) => {
        const filters: Record<string, string> = {};
        return {
          select() {
            return this;
          },
          eq(key: string, value: string) {
            filters[key] = value;
            return this;
          },
          maybeSingle() {
            return state.read(table, filters);
          },
        };
      },
    },
  }),
  activeOrganization: async () => ({
    organizationId: 'org',
    userId: 'user',
    entitlements: ['projects', 'purchasing'],
  }),
}));
vi.mock('../app/dashboard/owner-workspace-navigation', () => ({
  ownerWorkspaceNavigation: () => [
    { label: 'Leads' },
    { label: 'Projects' },
    { label: 'Quotations' },
  ],
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: { 'Cache-Control': 'no-store' },
  validSameOrigin: () => true,
}));
vi.mock('@business-os/database/quotations', () => ({
  createQuotationRepository: () => ({ commit: state.commit }),
}));
vi.mock('../app/dashboard/crm/leads/quick-add-action', () => ({
  createQuickLead: state.lead,
}));
vi.mock('../app/dashboard/crm/leads/[id]/lead-category-actions', () => ({
  classifyLead: state.category,
}));
vi.mock('../app/dashboard/crm/leads/lead-update-actions', () => ({
  logLeadUpdate: state.lead,
  scheduleLeadFollowUp: state.lead,
  changeLeadPriority: state.lead,
}));
vi.mock('../app/dashboard/crm/leads/lead-activity-actions', () => ({
  scheduleLeadActivity: state.lead,
  completeLeadActivity: state.lead,
}));
vi.mock('../app/dashboard/operations/actions', () => ({
  operationCommand: state.operation,
  siteCommand: state.site,
}));
vi.mock('../app/dashboard/quotations/[id]/conditions/route', () => ({
  POST: state.quote,
}));
vi.mock('../app/dashboard/projects/[id]/site/actions', () => ({
  saveProjectSite: state.project,
}));
vi.mock('../app/dashboard/projects/[id]/site/stage-checklist-actions', () => ({
  saveProjectMaterials: state.project,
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
  state.category.mockResolvedValue({ ok: true });
});

it('binds a category request to the exact lead, original version and current management grant', async () => {
  const payload = { leadId: id, version: 7, category: 'interior' };
  for (const permission of ['lead.view', 'lead.manage']) {
    state.permitted.mockImplementation(
      (_, access) => access.permission !== permission,
    );
    expect((await send('cmd_lead_category', payload)).status).toBe(403);
  }
  state.permitted.mockReturnValue(true);
  for (const patch of [
    { leadId: '11111111-1111-4111-8111-111111111111' },
    { version: '7' },
    { version: 0 },
    { version: 2147483648 },
    { category: 'unknown' },
    { organizationId: 'other' },
  ])
    expect(
      (await send('cmd_lead_category', { ...payload, ...patch })).status,
    ).toBe(422);
  expect(state.category).not.toHaveBeenCalled();
  expect((await send('cmd_lead_category', payload)).status).toBe(200);
  expect(state.category).toHaveBeenCalledExactlyOnceWith(payload);
  for (const ok of [false, undefined, 'true']) {
    state.category.mockResolvedValueOnce({ ok });
    const response = await send('cmd_lead_category', payload);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ saved: false });
  }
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
it.each(['task'])('checks the %s operation', async (kind) => {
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
    expect(response.status).toBe(403);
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

it('keeps the draft quotation base version and reports conflicts', async () => {
  const options = { section: 'Quotations' };
  const conditions = { kind: 'terms', warranty: '1 year' };
  const data = { conditions, version: 7 };
  state.quote.mockResolvedValue(new Response(null, { status: 409 }));
  const result = await send('cmd_quote', data, options);
  expect(result.status).toBe(409);
  const [request, params] = state.quote.mock.calls[0]!;
  expect(request.headers.get('x-mobile-revision')).toBe('7');
  expect(await request.json()).toEqual(conditions);
  expect(await params.params).toEqual({ id });
  expect((await send('cmd_quote', { conditions }, options)).status).toBe(422);
  expect(state.quote).toHaveBeenCalledTimes(1);
});

it.each(['milestone_progress'])(
  'permits %s with the original version but never substitutes an approval',
  async (action) => {
    const options = { section: 'Projects' };
    const payload = { action, input: { id, version: 9 } };
    const kind = 'cmd_op_' + action;
    state.operation.mockResolvedValue({ id });
    expect((await send(kind, payload, options)).status).toBe(200);
    expect(state.operation).toHaveBeenCalledExactlyOnceWith(payload);
    const approve = { ...payload, action: 'inspection_approve' };
    expect((await send(kind, approve, options)).status).toBe(422);
    const denied = await send('cmd_op_inspection_approve', approve, options);
    expect(denied.status).toBe(403);
    const missing = await send(kind, { action, input: { id } }, options);
    expect(missing.status).toBe(422);
    state.permitted.mockReturnValue(false);
    expect((await send(kind, payload, options)).status).toBe(403);
    expect(state.operation).toHaveBeenCalledTimes(1);
  },
);

it.each(['inspection_save', 'handover_save'])(
  'retains older %s payloads without advertising or replaying their generic writer',
  async (action) => {
    const payload = {
      action,
      input: {
        id,
        version: 9,
        results: [{ key: 'finish', result: 'pass', note: 'Original' }],
      },
    };
    const before = structuredClone(payload);
    expect(
      (await send('cmd_op_' + action, payload, { section: 'Projects' })).status,
    ).toBe(403);
    expect(
      await deliverMobileCommand('cmd_op_' + action, id, {
        payload: JSON.stringify(payload),
      }),
    ).toBe(false);
    expect(payload).toEqual(before);
    expect(state.operation).not.toHaveBeenCalled();
  },
);

it('uses project role checks and rejects approvals', async () => {
  const options = { section: 'Projects' };
  const report = { projectId: id, values: { completed_work: 'Tiling' } };
  state.project.mockResolvedValue({ saved: true });
  expect((await send('cmd_report_add', report, options)).status).toBe(200);
  const [project, action, form] = state.project.mock.calls[0]!;
  expect(project).toBe(id);
  expect(action).toBe('report_add');
  expect(form.get('completed_work')).toBe('Tiling');
  const invalid = { projectId: id, values: { status: 'approved' } };
  expect((await send('cmd_report_add', invalid, options)).status).toBe(422);
  const denied = await send('cmd_material_update', invalid, options);
  expect(denied.status).toBe(403);
  state.project.mockResolvedValue({ saved: false });
  const check = { projectId: id, values: { title: 'Check tiles' } };
  expect((await send('cmd_check_add', check, options)).status).toBe(422);
});

it('keeps material requests tied to the stage and activity', async () => {
  const options = { section: 'Projects' };
  const data = { projectId: id, items: '[]', stageId: id, activityIndex: 0 };
  state.project.mockResolvedValue({ saved: true });
  const response = await send('cmd_request_materials', data, options);
  expect(response.status).toBe(200);
  const [project, form, stage, activity] = state.project.mock.calls[0]!;
  expect([project, form.get('items'), stage, activity]).toEqual([
    id,
    '[]',
    id,
    0,
  ]);
});

it.each(['visit', 'followup'])(
  'binds %s outcomes to the queued appointment and rechecks its management grant',
  async (kind) => {
    const cmd = 'cmd_' + kind + '_result';
    const payload = {
      kind,
      id,
      version: 3,
      status: 'completed',
      outcome: 'Synthetic result',
    };
    const required =
      kind === 'visit' ? 'crm.site_visit.manage' : 'crm.followup.manage';
    for (const revoked of [required, 'lead.view']) {
      state.permitted.mockImplementation(
        (_, request) => request.permission !== revoked,
      );
      expect((await send(cmd, payload)).status).toBe(403);
    }
    state.permitted.mockReturnValue(true);
    expect((await send(cmd, { ...payload, id: 'different' })).status).toBe(422);
    expect((await send(cmd, { ...payload, kind: 'other' })).status).toBe(422);
    expect(state.lead).not.toHaveBeenCalled();
    expect((await send(cmd, payload)).status).toBe(200);
    expect(state.lead).toHaveBeenCalledExactlyOnceWith(payload);
    state.lead.mockResolvedValueOnce({ ok: false });
    expect((await send(cmd, payload)).status).toBe(422);
  },
);

it('clones only the exact issued revision of the authorized quotation', async () => {
  const quotationId = '11111111-1111-4111-8111-111111111111';
  const payload = { quotationId, version: 7 };
  const run = (input: object = payload) =>
    send('cmd_clone_quote', input, { section: 'Quotations' });
  const row = { id, quotation_id: quotationId, version: 7, status: 'issued' };
  const current = { data: { current_revision_id: id } };
  for (const denied of ['quotation.create', 'quotation.view']) {
    state.permitted.mockImplementation(
      (_, { permission }) => permission !== denied,
    );
    expect((await run()).status).toBe(403);
  }
  state.permitted.mockReturnValue(true);
  expect((await run({ ...payload, action: 'issue' })).status).toBe(422);
  expect(state.read).not.toHaveBeenCalled();
  for (const change of [
    { version: 8 },
    { status: 'draft' },
    { status: 'cancelled' },
  ]) {
    state.read.mockResolvedValueOnce({ data: { ...row, ...change } });
    expect((await run()).status).toBe(409);
  }
  state.read.mockResolvedValueOnce({ data: { ...row, quotation_id: id } });
  expect((await run()).status).toBe(403);
  state.read
    .mockResolvedValueOnce({ data: row })
    .mockResolvedValueOnce({ data: { current_revision_id: quotationId } });
  expect((await run()).status).toBe(409);
  expect(state.commit).not.toHaveBeenCalled();
  state.read
    .mockResolvedValueOnce({ data: row })
    .mockResolvedValueOnce(current);
  state.commit.mockResolvedValue('22222222-2222-4222-8222-222222222222');
  expect((await run()).status).toBe(200);
  expect(state.read).toHaveBeenCalledWith('quotation_revisions', {
    id,
    organization_id: 'org',
  });
  expect(state.read).toHaveBeenCalledWith('quotations', {
    id: quotationId,
    organization_id: 'org',
  });
  expect(state.commit).toHaveBeenCalledExactlyOnceWith('org', {
    action: 'clone',
    revision_id: id,
    version: 7,
  });
});

it('retains legacy inline stock commands without generic replay or receipt invention', async () => {
  const payload = {
      kind: 'stock',
      project_id: id,
      lot_id: id,
      source_location_id: id,
      idempotency_key: id,
      quantity: '0002.500000',
      reason: '  Exact saved text  ',
    },
    before = structuredClone(payload);
  expect(
    (await send('cmd_stock', payload, { section: 'Projects' })).status,
  ).toBe(403);
  expect(
    await deliverMobileCommand('cmd_stock', id, {
      payload: JSON.stringify(payload),
    }),
  ).toBe(false);
  expect(payload).toEqual(before);
  expect(state.site).not.toHaveBeenCalled();
  expect(state.operation).not.toHaveBeenCalled();
});

it.each([
  'stock_purchase_receipt',
  'stock_transfer',
  'stock_issue_to_site',
  'stock_return_from_site',
  'stock_consumption',
  'stock_scrap',
  'stock_damage',
  'stock_adjustment',
  'stock_count',
  'stock_reversal',
])('holds generic %s originals without requeueing stock', async (action) => {
  const payload = {
      action,
      input: {
        project_id: id,
        idempotency_key: id,
        quantity: '0002.500000',
        reason: '  Original movement reason  ',
      },
    },
    before = structuredClone(payload);
  expect(
    (await send('cmd_op_' + action, payload, { section: 'Projects' })).status,
  ).toBe(403);
  expect(
    await deliverMobileCommand('cmd_op_' + action, id, {
      payload: JSON.stringify(payload),
    }),
  ).toBe(false);
  expect(state.site).not.toHaveBeenCalled();
  expect(state.operation).not.toHaveBeenCalled();
  expect(payload).toEqual(before);
});

it('retains genuine legacy inline snag input without treating its phone UUID or old saved flag as a receipt', async () => {
  const payload = {
    kind: 'snag',
    project_id: id,
    title: '  Original snag  ',
    description: ' exact text ',
    priority: 'low',
  };
  const before = structuredClone(payload);
  expect(
    (await send('cmd_snag', payload, { section: 'Projects' })).status,
  ).toBe(403);
  expect(
    await deliverMobileCommand('cmd_snag', id, {
      payload: JSON.stringify(payload),
    }),
  ).toBe(false);
  expect(payload).toEqual(before);
  expect(state.site).not.toHaveBeenCalled();
  expect(state.operation).not.toHaveBeenCalled();
});
it.each([
  'snag_create',
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
])('keeps %s out of the generic command worker', async (action) => {
  const payload = {
    action,
    input: {
      id,
      version: 7,
      resolution: '  Exact original resolution  ',
      verification: '  Exact original verification  ',
    },
  };
  const before = structuredClone(payload);
  expect(
    (await send('cmd_op_' + action, payload, { section: 'Projects' })).status,
  ).toBe(403);
  expect(
    await deliverMobileCommand('cmd_op_' + action, id, {
      payload: JSON.stringify(payload),
    }),
  ).toBe(false);
  expect(state.site).not.toHaveBeenCalled();
  expect(state.operation).not.toHaveBeenCalled();
  expect(payload).toEqual(before);
});
