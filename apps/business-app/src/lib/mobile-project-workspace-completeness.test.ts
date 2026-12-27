import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  commercial: vi.fn(),
  page: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  catalog: vi.fn(),
  denied: new Set<string>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw Error('Project not found');
  },
}));
vi.mock('@business-os/auth', () => ({
  canAccess: (_: unknown, input: { permission: string }) =>
    !mock.denied.has(input.permission),
}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: mock.page,
  activeOrganization: mock.active,
}));
vi.mock('../app/dashboard/commercial/service', () => ({
  commercialServices: mock.commercial,
}));
vi.mock('../app/dashboard/finance/quote-construction-handoff', () => ({
  syncQuotedConstructionTimeline: vi.fn(),
}));
vi.mock('@business-os/database/marketplace', () => ({
  createMarketplaceRepository: () => ({ catalog: mock.catalog }),
}));
import { DomainError } from '@business-os/shared';
import { projectWorkspace } from '../app/dashboard/projects/project-v2-data';
import {
  readProjectWorkspaceTasks,
  requireProjectRpcRead,
  requireProjectTableRead,
} from '../app/dashboard/projects/project-workspace-completeness';
const org = '22222222-2222-4222-8222-222222222222';
const project = '33333333-3333-4333-8333-333333333333';
const actor = '11111111-1111-4111-8111-111111111111';
const customer = '44444444-4444-4444-8444-444444444444';
const row = {
  id: project,
  organization_id: org,
  customer_id: customer,
  name: 'Synthetic project',
  code: 'test',
  status: 'active',
  project_type: '',
  site_address: {},
  created_at: '2026-12-23T10:00:00Z',
  industry_id: null,
};
const completeRpcs: Record<string, unknown> = {
  project_site_read: {
    project: row,
    stage: 'execution',
    role: 'manager',
    can_manage: true,
    reports: [],
    materials: [],
    checks: [],
    media: [],
    designs: [],
    team: [],
    gate: [],
    member_options: [],
  },
  construction_project_read: { stages: [], roles: [] },
  construction_stage_record_read: { links: [], options: [] },
  project_stage_guidance_read: [],
  project_stage_checklist_read: {
    work: [],
    checks: [],
    optional: [],
    events: [],
  },
  construction_stage_qc_item_read: { can_review: false, reviews: [] },
  construction_quality_read: { stages: [] },
  construction_stage_execution_read: [],
  project_material_access_read: {
    can_order: false,
    can_approve: false,
    grants: [],
    delivery: [],
  },
  project_agreement_read: { execution_authorized: false },
  project_preflight_read: {
    inspection_done: false,
    measurements_done: false,
    signed_ready: false,
  },
  project_advance_read: { available: false },
  project_stage_item_schedule_read: [],
  project_curing_read: {
    plans: [],
    rounds: [],
    can_record: false,
    can_plan: false,
    supervisor: false,
  },
  project_boq_items_read: [],
  project_design_flow_read: { designs: [], decisions: [] },
  project_client_request_list: [],
  lead_quotation_list: [],
  quotation_final_choices: {},
};
type Query = {
  table: string;
  columns: string;
  single: boolean;
  offset: number;
  end: number | null;
  limit: number | null;
};
type Result = { data: unknown; error: unknown; count?: number | null };
const tables = new Map<string, Result | ((query: Query) => Result)>();
const rpcOverrides = new Map<string, Result | Error>();
const client = { rpc: mock.rpc, from: mock.from };
const services = () => ({
  client,
  org,
  context: { organizationId: org, entitlements: ['projects'] },
  authorization: {
    requireAuthenticatedUser: vi
      .fn()
      .mockResolvedValue({ id: actor, email: '' }),
  },
  repository: {
    organization: vi.fn().mockResolvedValue({
      id: org,
      name: 'Synthetic company',
      default_currency: 'INR',
    }),
    industries: vi.fn().mockResolvedValue([]),
  },
  user: { id: actor, email: '' },
});
const load = () =>
  projectWorkspace(project, false, { readOnly: true, requireComplete: true });
beforeEach(() => {
  vi.resetAllMocks();
  mock.denied.clear();
  tables.clear();
  rpcOverrides.clear();
  mock.commercial.mockResolvedValue(services());
  mock.page.mockResolvedValue(services());
  mock.active.mockResolvedValue({
    organizationId: org,
    entitlements: ['projects'],
  });
  mock.catalog.mockResolvedValue([]);
  mock.rpc.mockImplementation(async (name: string) => {
    const override = rpcOverrides.get(name);
    if (override instanceof Error) throw override;
    return (
      override ?? { data: structuredClone(completeRpcs[name]), error: null }
    );
  });
  mock.from.mockImplementation((table: string) => {
    const state: Query = {
      table,
      columns: '*',
      single: false,
      offset: 0,
      end: null,
      limit: null,
    };
    const query = {
      select(columns: string) {
        state.columns = columns;
        return query;
      },
      eq() {
        return query;
      },
      neq() {
        return query;
      },
      in() {
        return query;
      },
      order() {
        return query;
      },
      limit(value: number) {
        state.limit = value;
        return query;
      },
      range(start: number, end: number) {
        state.offset = start;
        state.end = end;
        return query;
      },
      maybeSingle() {
        state.single = true;
        return query;
      },
      then(
        resolve: (value: Result) => unknown,
        reject: (error: unknown) => unknown,
      ) {
        let value = tables.get(table);
        if (typeof value === 'function') value = value(state);
        value ??= {
          data: state.single
            ? table === 'projects'
              ? row
              : table === 'customers'
                ? { id: customer, display_name: 'Client' }
                : null
            : [],
          error: null,
          count: 0,
        };
        return Promise.resolve(value).then(resolve, reject);
      },
    };
    return query;
  });
});

describe('complete rich project projection', () => {
  it('loads the actual projection with explicit confirmed empty collections', async () => {
    const result = await load();
    expect(result.deniedPanels).toEqual([]);
    expect(result.project.id).toBe(project);
    expect(result.flow.curing?.plans).toEqual([]);
    expect(result.materialBudget).toBeNull();
  });
  it.each(
    Object.keys(completeRpcs).filter(
      (name) =>
        !['lead_quotation_list', 'quotation_final_choices'].includes(name),
    ),
  )('does not empty a panel after %s transport failure', async (name) => {
    rpcOverrides.set(name, { data: null, error: { code: '08006' } });
    await expect(load()).rejects.toThrow();
  });
  it.each([
    'project_curing_read',
    'project_design_flow_read',
    'project_stage_guidance_read',
    'project_material_access_read',
    'construction_quality_read',
  ])('rejects malformed successful %s payloads', async (name) => {
    rpcOverrides.set(name, { data: {}, error: null });
    await expect(load()).rejects.toThrow();
  });
  it('keeps canonical watchman denials explicit while transport failures remain incomplete', async () => {
    mock.commercial.mockRejectedValue(new DomainError('FORBIDDEN'));
    rpcOverrides.set('project_site_read', {
      data: {
        ...(completeRpcs.project_site_read as object),
        role: 'watchman',
        can_manage: false,
      },
      error: null,
    });
    for (const name of [
      'project_stage_checklist_read',
      'project_stage_guidance_read',
      'construction_quality_read',
      'project_boq_items_read',
      'project_design_flow_read',
    ])
      rpcOverrides.set(name, { data: null, error: { code: '42501' } });
    const result = await load();
    expect(result.site?.role).toBe('watchman');
    expect(result.permissions.manage).toBe(false);
    expect(result.deniedPanels).toEqual(
      expect.arrayContaining([
        'Stage guidance',
        'Work and field checks',
        'Structural inspections',
        'BOQ items',
        'Design records',
      ]),
    );
    rpcOverrides.set(
      'project_curing_read',
      new Error('Connection interrupted'),
    );
    await expect(load()).rejects.toThrow('Connection interrupted');
  });
  it('does not downgrade an authorization outage into an assigned-user fallback', async () => {
    mock.commercial.mockRejectedValue(new DomainError('INTERNAL_ERROR'));
    await expect(load()).rejects.toThrow();
    expect(mock.page).not.toHaveBeenCalled();
  });
  it('refuses lost project access despite still-readable unrelated panels', async () => {
    mock.commercial.mockRejectedValue(new DomainError('FORBIDDEN'));
    rpcOverrides.set('project_site_read', {
      data: null,
      error: { code: '42501' },
    });
    await expect(load()).rejects.toThrow('Project not found');
  });
  it('does not swallow catalog or nested BOQ budget failures', async () => {
    mock.catalog.mockRejectedValue(Error('Catalog unavailable'));
    await expect(load()).rejects.toThrow('Catalog unavailable');
    mock.catalog.mockResolvedValue([]);
    tables.set('construction_boq_documents', {
      data: null,
      error: { code: '08006' },
      count: null,
    });
    await expect(load()).rejects.toThrow();
    tables.set('construction_boq_documents', {
      data: [{ summary: [{ head: 1, amount: 'unknown' }] }],
      error: null,
      count: 1,
    });
    await expect(load()).rejects.toThrow();
  });
  it('does not hide quotation relationship failures behind empty history', async () => {
    tables.set('leads', { data: [{ id: actor }], error: null, count: 1 });
    rpcOverrides.set('lead_quotation_list', {
      data: null,
      error: { code: '08006' },
    });
    await expect(load()).rejects.toThrow();
    rpcOverrides.set('lead_quotation_list', {
      data: [{ quotation_id: actor }],
      error: null,
    });
    tables.set('quotations', (q) =>
      q.limit === 100
        ? { data: null, error: { code: '08006' }, count: null }
        : { data: [], error: null, count: 0 },
    );
    await expect(load()).rejects.toThrow();
  });
  it('refuses provider truncation and uncertain table counts', async () => {
    tables.set('payments', { data: [], error: null, count: 1 });
    await expect(load()).rejects.toThrow();
    tables.set('payments', { data: [], error: null, count: null });
    await expect(load()).rejects.toThrow();
  });
  it('never runs mutating handoff recovery in a feed projection', async () => {
    await expect(
      projectWorkspace(project, false, { requireComplete: true }),
    ).rejects.toThrow();
    expect(mock.commercial).not.toHaveBeenCalled();
  });
});

describe('complete deterministic project task pages', () => {
  const task = (i: number) => ({
    id: String(i).padStart(8, '0'),
    project_id: project,
    title: 'Task ' + i,
    status: 'todo',
    planned_start: null,
    completion_percentage: '0',
    weight: '1',
  });
  it('retains incoming tasks beyond the 12000-row prior reuse inventory', async () => {
    const all = Array.from({ length: 12001 }, (_, i) => task(i));
    tables.set('project_tasks', (q) => ({
      data: all.slice(q.offset, q.end! + 1),
      error: null,
      count: all.length,
    }));
    const result = await readProjectWorkspaceTasks(
      client as never,
      org,
      project,
      true,
    );
    expect(result.data).toEqual(all);
    expect(result.count).toBe(12001);
  });
  it.each(['count', 'duplicate', 'partial', 'overflow'])(
    'refuses a %s page instead of checkpointing an incomplete aggregate',
    async (kind) => {
      tables.set('project_tasks', (q) => {
        const total =
          kind === 'overflow'
            ? 50001
            : kind === 'count' && q.offset
              ? 601
              : 600;
        const data = Array.from(
          { length: Math.min(500, total - q.offset) },
          (_, i) => task(i + (kind === 'duplicate' && q.offset ? 0 : q.offset)),
        );
        if (kind === 'partial') data.pop();
        return { data, error: null, count: total };
      });
      await expect(
        readProjectWorkspaceTasks(client as never, org, project, true),
      ).rejects.toThrow();
    },
  );
  it('distinguishes a defined historical window from a partial page', () => {
    expect(() =>
      requireProjectTableRead(
        { data: [{ id: actor }], count: 5, error: null },
        { window: 1 },
      ),
    ).not.toThrow();
    expect(() =>
      requireProjectTableRead(
        { data: [], count: 5, error: null },
        { window: 1 },
      ),
    ).toThrow();
    expect(() =>
      requireProjectRpcRead('unknown_writer', {
        data: null,
        error: { code: '42501' },
      }),
    ).toThrow();
  });
});
