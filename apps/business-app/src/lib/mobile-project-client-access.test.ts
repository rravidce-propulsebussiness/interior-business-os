import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  context: { organizationId: 'company' } as { organizationId: string } | null,
  permissions: new Set<string>(),
  project: {} as Record<string, unknown> | null,
  customer: {} as Record<string, unknown> | null,
  access: [] as unknown[],
  queries: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  rpc: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth', () => ({
  canAccess: (
    _context: unknown,
    input: { permission: string; moduleKey: string },
  ) => state.permissions.has(input.permission + ':' + input.moduleKey),
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => state.context,
  pageServices: async () => ({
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
          maybeSingle: async () => ({
            data: table === 'projects' ? state.project : state.customer,
            error: null,
          }),
        };
        return builder;
      },
      rpc: async (name: string, input: unknown) => {
        state.rpc(name, input);
        return { data: state.access, error: null };
      },
    },
  }),
}));
import { loadProjectClientAccess } from '../app/dashboard/projects/project-client-access-data';

const input = {
  projectId: 'project',
  customerId: 'customer',
  organizationId: 'company',
};
beforeEach(() => {
  state.context = { organizationId: 'company' };
  state.permissions = new Set(['project.view:projects', 'customer.manage:crm']);
  state.project = {
    id: 'project',
    customer_id: 'customer',
    name: 'Example home',
    status: 'active',
    is_sales_prospect: false,
  };
  state.customer = {
    id: 'customer',
    email: 'client@example.invalid',
    status: 'active',
    is_sales_prospect: false,
  };
  state.access = [];
  state.queries = [];
  state.rpc.mockClear();
});

describe('shared project client-access data', () => {
  it('keeps the exact company/project/customer filters and emits only this project access metadata', async () => {
    state.access = [
      {
        project_id: 'project',
        email: 'client@example.invalid',
        active: true,
        created_at: '2026-12-22',
        secret: 'excluded',
      },
      { project_id: 'other', email: 'another@example.invalid', active: true },
    ];
    const result = await loadProjectClientAccess(input);
    expect(state.queries[0]).toEqual({
      table: 'projects',
      filters: [
        ['organization_id', 'company'],
        ['id', 'project'],
        ['customer_id', 'customer'],
        ['removed_from_workspace', false],
        ['is_sales_prospect', false],
        ['status', 'active'],
      ],
    });
    expect(state.queries[1]?.filters).toEqual([
      ['organization_id', 'company'],
      ['id', 'customer'],
    ]);
    expect(state.rpc).toHaveBeenCalledWith('client_portal_access_list', {
      p_organization_id: 'company',
      p_customer_id: 'customer',
    });
    expect(result).toEqual({
      customerId: 'customer',
      customerEmail: 'client@example.invalid',
      projects: [{ id: 'project', name: 'Example home' }],
      existing: [
        {
          project_id: 'project',
          project_name: 'Example home',
          email: 'client@example.invalid',
          active: true,
          created_at: '2026-12-22',
        },
      ],
      lockedProject: true,
    });
  });

  it('refuses changed companies and missing view/manage permissions before querying records', async () => {
    state.context = { organizationId: 'other' };
    expect(await loadProjectClientAccess(input)).toBeNull();
    state.context = null;
    expect(await loadProjectClientAccess(input)).toBeNull();
    state.context = { organizationId: 'company' };
    for (const permissions of [
      [],
      ['project.view:projects'],
      ['customer.manage:crm'],
    ]) {
      state.permissions = new Set(permissions);
      expect(await loadProjectClientAccess(input)).toBeNull();
    }
    expect(state.queries).toEqual([]);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('rejects unrelated or inactive project results instead of preparing client controls', async () => {
    for (const fields of [
      { id: 'other' },
      { customer_id: 'other' },
      { status: 'completed' },
      { is_sales_prospect: true },
    ]) {
      state.project = {
        id: 'project',
        customer_id: 'customer',
        name: 'Example home',
        status: 'active',
        is_sales_prospect: false,
        ...fields,
      };
      expect(await loadProjectClientAccess(input)).toBeNull();
    }
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('does not expose an unrelated customer or offer invitations for an inactive customer', async () => {
    state.customer = { ...state.customer, id: 'other' };
    expect(await loadProjectClientAccess(input)).toBeNull();
    state.customer = { ...state.customer, id: 'customer', status: 'inactive' };
    expect((await loadProjectClientAccess(input))?.projects).toEqual([]);
  });
});
