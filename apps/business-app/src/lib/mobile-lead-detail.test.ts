import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({
  organizationId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  leadId: '33333333-3333-4333-8333-333333333333',
  context: null as { organizationId: string; userId: string } | null,
  afterContext: undefined as
    { organizationId: string; userId: string } | null | undefined,
  contextReads: 0,
  permissions: new Set<string>(),
  freshPermissions: new Set<string>(),
  lead: null as Record<string, unknown> | null,
  leadError: null as unknown,
  activities: [] as Array<Record<string, unknown>>,
  quotes: [] as Array<Record<string, unknown>>,
  alterPage: undefined as
    | ((page: {
        rows: Array<Record<string, unknown>>;
        total: number;
        page: number;
      }) => unknown)
    | undefined,
  queries: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  pages: [] as number[],
  inFlight: 0,
  maxInFlight: 0,
  authorize: vi.fn(),
  rpc: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth', () => ({
  canAccess: (
    context: { permissions: Set<string> },
    input: { permission: string; moduleKey: string },
  ) => context.permissions.has(input.permission + ':' + input.moduleKey),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => {
    state.contextReads++;
    return state.contextReads === 1 || state.afterContext === undefined
      ? state.context
      : state.afterContext;
  },
}));
vi.mock('../app/dashboard/crm/service', async () => {
  const { z } = await import('zod');
  return {
    resultSchema: z.object({
      rows: z.array(z.record(z.string(), z.unknown())),
      total: z.number(),
      page: z.number(),
    }),
    optionRows: (rows: Array<Record<string, unknown>>) =>
      rows.map((row) => ({
        value: String(row.id ?? row.user_id),
        label: String(row.name ?? row.full_name),
      })),
    crmServices: async () => ({
      org: state.organizationId,
      context: { organizationId: state.organizationId, userId: state.userId },
      allowed: (permission: string, module = 'crm') =>
        state.permissions.has(permission + ':' + module),
      client: {
        from(table: string) {
          const query = { table, filters: [] as Array<[string, unknown]> };
          state.queries.push(query);
          const builder = {
            select: () => builder,
            eq(field: string, value: unknown) {
              query.filters.push([field, value]);
              return builder;
            },
            in(field: string, value: unknown) {
              query.filters.push([field, value]);
              return builder;
            },
            maybeSingle: async () => ({
              data: state.lead,
              error: state.leadError,
            }),
            then(resolve: (value: unknown) => unknown) {
              return Promise.resolve({
                data:
                  table === 'organization_industries'
                    ? [{ industry_id: 'construction' }]
                    : [],
                error: null,
              }).then(resolve);
            },
            insert: state.mutate,
            update: state.mutate,
            delete: state.mutate,
          };
          return builder;
        },
        rpc: (...args: unknown[]) => state.rpc(...args),
      },
      crm: {
        async search(
          entity: string,
          filter: { lead_id: string },
          page: number,
        ) {
          expect(entity).toBe('lead_activities');
          expect(filter).toEqual({ lead_id: state.leadId });
          state.pages.push(page);
          state.maxInFlight = Math.max(state.maxInFlight, ++state.inFlight);
          try {
            await new Promise((resolve) => setTimeout(resolve, 1));
            const result = {
              rows: state.activities
                .slice((page - 1) * 25, page * 25)
                .map((row) => ({ ...row })),
              total: state.activities.length,
              page,
            };
            return state.alterPage ? state.alterPage(result) : result;
          } finally {
            state.inFlight--;
          }
        },
        save: state.mutate,
        command: state.mutate,
        convert: state.mutate,
      },
      repository: {
        organization: async () => ({
          id: state.organizationId,
          name: 'Fixture company',
          plan_id: 'plan',
          default_timezone: 'Asia/Kolkata',
        }),
        plans: async () => [{ id: 'plan', name: 'Fixture plan' }],
        industries: async () => [
          {
            id: 'construction',
            key: 'construction',
            name: 'Construction',
            status: 'active',
          },
        ],
      },
      authorization: {
        requireAuthenticatedUser: async () => ({
          id: state.userId,
          email: 'owner@example.test',
        }),
        requirePermission: (...args: unknown[]) => state.authorize(...args),
      },
    }),
  };
});
vi.mock('../app/dashboard/crm/lookups', () => ({
  lookups: async () => ({
    stages: { rows: [{ id: 'stage', name: 'Qualified', outcome: 'open' }] },
    team: [{ user_id: state.userId, full_name: 'Fixture owner' }],
    reasons: { rows: [] },
    requirements: {
      rows: [
        {
          key: 'floors',
          name: 'Floors',
          required: true,
          field_type: 'number',
          industry_id: 'construction',
        },
        {
          key: 'furniture',
          name: 'Furniture',
          field_type: 'text',
          industry_id: 'interior',
        },
      ],
    },
  }),
  leadFields: () => [
    { key: 'name', label: 'Name', required: true },
    { key: 'industry_id', label: 'Industry' },
    { key: 'service_type', label: 'Service' },
    { key: 'notes', label: 'Requirement summary', type: 'textarea' },
  ],
}));

import { loadLeadDetail } from '../app/dashboard/crm/leads/lead-detail-data';

function history(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: 'dddddddd-dddd-4ddd-8ddd-' + String(index + 1).padStart(12, '0'),
    organization_id: state.organizationId,
    lead_id: state.leadId,
    activity_type: index % 2 ? 'phone_call' : 'note',
    subject: 'Conversation ' + (index + 1),
    body: 'Requested a site visit',
    occurred_at: new Date(Date.UTC(2026, 11, 22) - index * 60000).toISOString(),
    system_generated: false,
    private_metadata: 'not projected into the timeline',
  }));
}
beforeEach(() => {
  state.context = {
    organizationId: state.organizationId,
    userId: state.userId,
  };
  state.afterContext = undefined;
  state.contextReads = 0;
  state.permissions = new Set([
    'lead.view:crm',
    'lead.manage:crm',
    'crm.followup.manage:crm',
    'crm.site_visit.manage:crm',
    'crm.activity.create:crm',
    'quotation.create:quotation',
    'quotation.view:quotation',
    'lead.win:crm',
    'lead.convert:crm',
    'lead.assign:crm',
    'project.view:projects',
  ]);
  state.freshPermissions = new Set(state.permissions);
  state.lead = {
    id: state.leadId,
    organization_id: state.organizationId,
    version: 4,
    name: 'Fixture homeowner',
    lead_number: 'LEAD-042',
    phone: '+919111111111',
    phone_normalized: '919111111111',
    email: 'homeowner@example.test',
    stage_id: 'stage',
    assigned_to: state.userId,
    next_follow_up_at: null,
    lifecycle: 'open',
    converted_project_id: null,
    industry_id: 'construction',
    service_type: 'construction',
    requirements: { floors: 2 },
    budget_min: 250000,
    budget_max: null,
    location: 'Chennai',
    notes: 'New house',
  };
  state.leadError = null;
  state.activities = history(31);
  state.quotes = [
    {
      revision_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      quotation_number: 'QUOTE-042',
      status: 'draft',
      amount: '300000',
      shared: false,
    },
  ];
  state.alterPage = undefined;
  state.queries = [];
  state.pages = [];
  state.inFlight = 0;
  state.maxInFlight = 0;
  state.authorize.mockReset().mockImplementation(async () => ({
    ...state.context,
    permissions: state.freshPermissions,
  }));
  state.rpc
    .mockReset()
    .mockImplementation(async () => ({ data: state.quotes, error: null }));
  state.mutate.mockReset();
});

describe('shared lead detail data', () => {
  it('preserves website page, permissions, field rules and the exact raw edit identity without writes', async () => {
    const result = await loadLeadDetail(state.leadId, {
      page: 2,
      params: { page: '2' },
    });
    expect(result?.organizationId).toBe(state.organizationId);
    expect(result?.userId).toBe(state.userId);
    expect(result?.shell).toMatchObject({
      companyName: 'Fixture company',
      accountLabel: 'owner',
      planLabel: 'Fixture plan',
      currentHref: '/dashboard/crm/leads',
    });
    expect(result?.props.lead).toEqual(state.lead);
    expect(result?.props).toMatchObject({
      historyPage: 2,
      historyTotal: 31,
      timezone: 'Asia/Kolkata',
      permissions: { view: true, manage: true, viewQuote: true },
    });
    expect(result?.props.history.map((entry) => entry.title)).toEqual(
      Array.from({ length: 6 }, (_, index) => 'Conversation ' + (index + 26)),
    );
    expect(result?.props.history[0]).not.toHaveProperty('private_metadata');
    expect(result?.props.fields.map((field) => field.key)).toEqual([
      'name',
      'notes',
      'requirements.floors',
    ]);
    expect(result?.props.editing).toMatchObject({
      id: state.leadId,
      version: 4,
      budget_min: '250000',
      budget_max: null,
    });
    expect(result?.props.editing).not.toHaveProperty('stage_id');
    expect(result?.props.editing).not.toHaveProperty('assigned_to');
    expect(state.queries[0]).toEqual({
      table: 'leads',
      filters: [
        ['organization_id', state.organizationId],
        ['id', state.leadId],
      ],
    });
    expect(state.pages).toEqual([2]);
    expect(state.authorize).toHaveBeenCalledWith(
      state.organizationId,
      'lead.view',
      { moduleKey: 'crm' },
    );
    expect(state.contextReads).toBe(2);
    expect(state.mutate).not.toHaveBeenCalled();
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it('loads complete ordered history with at most four page reads in flight', async () => {
    state.activities = history(151);
    const result = await loadLeadDetail(state.leadId, {
      fullHistory: true,
      page: 3,
    });
    expect(result?.props.historyPage).toBe(1);
    expect(result?.props.historyTotal).toBe(151);
    expect(result?.props.history.map((row) => row.id)).toEqual(
      state.activities.map((row) => row.id),
    );
    expect(state.pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(state.maxInFlight).toBe(4);
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it.each([
    'missing',
    'duplicate',
    'shifted',
    'wrong_page',
    'wrong_lead',
    'wrong_company',
  ])(
    'rejects %s history instead of marking a partial copy complete',
    async (kind) => {
      state.activities = history(51);
      state.alterPage = (page) => {
        if (page.page !== 2) return page;
        if (kind === 'missing') page.rows.pop();
        if (kind === 'duplicate') page.rows[0]!.id = state.activities[0]!.id;
        if (kind === 'shifted') page.total++;
        if (kind === 'wrong_page') page.page++;
        if (kind === 'wrong_lead') page.rows[0]!.lead_id = state.userId;
        if (kind === 'wrong_company')
          page.rows[0]!.organization_id = state.userId;
        return page;
      };
      await expect(
        loadLeadDetail(state.leadId, { fullHistory: true }),
      ).rejects.toThrow();
      expect(state.mutate).not.toHaveBeenCalled();
    },
  );

  it('refuses oversized history before requesting additional pages', async () => {
    state.activities = history(5001);
    await expect(
      loadLeadDetail(state.leadId, { fullHistory: true }),
    ).rejects.toThrow('VALIDATION_FAILED');
    expect(state.pages).toEqual([1]);
  });

  it('rejects a missing view grant and unrelated lead identity before loading history', async () => {
    state.permissions.delete('lead.view:crm');
    await expect(loadLeadDetail(state.leadId)).rejects.toThrow('FORBIDDEN');
    expect(state.queries).toEqual([]);
    state.permissions.add('lead.view:crm');
    state.lead!.organization_id = state.userId;
    await expect(loadLeadDetail(state.leadId)).rejects.toThrow('FORBIDDEN');
    expect(state.pages).toEqual([]);
  });

  it('distinguishes a temporary record read failure from a missing lead', async () => {
    state.lead = null;
    state.leadError = { message: 'Temporary connection failure' };
    await expect(
      loadLeadDetail(state.leadId, { fullHistory: true }),
    ).rejects.toThrow('INTERNAL_ERROR');
    expect(state.pages).toEqual([]);
    state.leadError = null;
    await expect(
      loadLeadDetail(state.leadId, { fullHistory: true }),
    ).resolves.toBeNull();
    expect(state.pages).toEqual([]);
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it('does not emit data when the selected company or fresh grants change during reads', async () => {
    state.afterContext = { organizationId: state.userId, userId: state.userId };
    await expect(
      loadLeadDetail(state.leadId, { fullHistory: true }),
    ).rejects.toThrow('FORBIDDEN');
    state.contextReads = 0;
    state.afterContext = undefined;
    state.freshPermissions.delete('lead.manage:crm');
    await expect(
      loadLeadDetail(state.leadId, { fullHistory: true }),
    ).rejects.toThrow('FORBIDDEN');
    expect(state.authorize).toHaveBeenCalledTimes(2);
  });

  it('omits quotation metadata when quotation view permission is absent', async () => {
    state.permissions.delete('quotation.view:quotation');
    state.freshPermissions.delete('quotation.view:quotation');
    const result = await loadLeadDetail(state.leadId);
    expect(result?.props.quotes).toEqual([]);
    expect(result?.props.permissions.viewQuote).toBe(false);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('keeps the website wrapper and phone runtime on the same full lead UI and action boundaries', () => {
    const directory = new URL('../app/dashboard/crm/leads/', import.meta.url);
    const page = readFileSync(new URL('[id]/page.tsx', directory), 'utf8');
    const view = readFileSync(
      new URL('lead-detail-view.tsx', directory),
      'utf8',
    );
    expect(page).toContain('<LeadDetailView {...data.props} />');
    expect(page).not.toContain(".from('leads')");
    expect(view).toContain('data-phone-lead=');
    expect(view).toContain("submitAction={saveCrm.bind(null, 'leads')}");
    expect(view).toContain(
      "offlineKind={{ kind: 'leads', id, version: l.version }}",
    );
    for (const component of [
      'LeadStageSelect',
      'LeadAssigneeSelect',
      'LeadFollowUpSetter',
      'LeadActivityScheduler',
      'LeadUpdateComposer',
      'LeadQuotePreview',
      'LeadCategoryEditor',
      'LeadHistoryTimeline',
      'Pagination',
    ])
      expect(view).toContain('<' + component);
    expect(view).not.toMatch(/auth\/server|crmServices|\.from\(/);
  });
});
