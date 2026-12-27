import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  org: '11111111-1111-4111-8111-111111111111',
  user: '22222222-2222-4222-8222-222222222222',
  raw: [] as Array<Record<string, unknown>>,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  tableError: '',
  grants: new Set<string>(),
  freshGrants: new Set<string>(),
  afterOrg: '',
  pages: [] as number[],
  active: 0,
  maxActive: 0,
  alter: undefined as
    | undefined
    | ((page: {
        rows: Array<Record<string, unknown>>;
        total: number;
        page: number;
        page_size: number;
      }) => unknown),
  shared: new Set<string>(),
  final: {} as Record<string, string>,
  marked: {} as Record<string, string>,
  rpcError: '',
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  queryCalls: [] as Array<{ table: string; ids: string[]; org: string }>,
  mutate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => ({
    userId: mock.user,
    organizationId: mock.org,
  }),
}));
vi.mock('@business-os/auth', () => ({
  canAccess: (
    context: { grants: Set<string> },
    input: { permission: string },
  ) => context.grants.has(input.permission),
}));
vi.mock('../app/dashboard/commercial/service', () => ({
  commercialServices: async () => ({
    org: mock.org,
    context: { userId: mock.user, organizationId: mock.org },
    allowed: (permission: string) => mock.grants.has(permission),
    authorization: {
      requireAuthenticatedUser: async () => ({
        id: mock.user,
        email: 'owner@example.test',
      }),
      requirePermission: async () => ({
        userId: mock.user,
        organizationId: mock.afterOrg || mock.org,
        grants: mock.freshGrants,
      }),
    },
    repository: {
      organization: async () => ({
        id: mock.org,
        name: 'Fixture company',
        default_currency: 'INR',
      }),
      industries: async () => [{ id: 'construction', name: 'Construction' }],
    },
    commercial: {
      async search(
        org: string,
        entity: string,
        query: string,
        page: number,
        status: string,
      ) {
        expect([org, entity, query, status]).toEqual([
          mock.org,
          'quotations',
          '',
          '',
        ]);
        mock.pages.push(page);
        mock.maxActive = Math.max(mock.maxActive, ++mock.active);
        try {
          await new Promise((resolve) => setTimeout(resolve, 1));
          const result = {
            rows: mock.raw
              .slice((page - 1) * 25, page * 25)
              .map((row) => ({ ...row })),
            total: mock.raw.length,
            page,
            page_size: 25,
          };
          return mock.alter ? mock.alter(result) : result;
        } finally {
          mock.active--;
        }
      },
      commit: mock.mutate,
    },
    client: {
      from(table: string) {
        let ids: string[] = [];
        let org = '';
        let head = false;
        const builder = {
          select(_fields: string, options?: { head?: boolean }) {
            head = options?.head === true;
            return builder;
          },
          eq(field: string, value: string) {
            if (field === 'organization_id') org = value;
            return builder;
          },
          neq: () => builder,
          in(_field: string, values: string[]) {
            ids = values;
            return builder;
          },
          insert: mock.mutate,
          update: mock.mutate,
          delete: mock.mutate,
          then(resolve: (value: unknown) => unknown) {
            mock.queryCalls.push({ table, ids, org });
            expect(org).toBe(mock.org);
            expect(ids.length).toBeLessThanOrEqual(100);
            const data = head
              ? null
              : (mock.tables[table] ?? []).filter((row) =>
                  ids.includes(String(row.id)),
                );
            return Promise.resolve({
              data,
              error: mock.tableError === table ? { code: '08006' } : null,
              ...(head ? { count: mock.tables.quotations?.length ?? 0 } : {}),
            }).then(resolve);
          },
        };
        return builder;
      },
      async rpc(name: string, args: Record<string, unknown>) {
        mock.rpcCalls.push({ name, args });
        const ids = (args.p_revision_ids ??
          args.p_customer_ids ??
          args.p_quotation_ids) as string[];
        expect(ids.length).toBeLessThanOrEqual(100);
        if (mock.rpcError === name)
          return { data: null, error: { code: '08006' } };
        const data =
          name === 'quotation_shared_revisions'
            ? ids.filter((id) => mock.shared.has(id))
            : name === 'quotation_final_eligible'
              ? Object.fromEntries(ids.map((id) => [id, true]))
              : Object.fromEntries(
                  ids.flatMap((id) => {
                    const value = (
                      name === 'quotation_final_choices'
                        ? mock.final
                        : mock.marked
                    )[id];
                    return value ? [[id, value]] : [];
                  }),
                );
        return { data, error: null };
      },
    },
  }),
}));
import {
  loadQuotationDirectory,
  loadQuotations,
} from '../app/dashboard/quotations/workspace-data';
import {
  quotationDirectoryProps,
  quotationDirectoryQuery,
  selectQuotationDirectory,
} from '../app/dashboard/quotations/quotation-directory-projector';

const id = (family: number, n: number) =>
  `${family}${'0'.repeat(7)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
function populate(count: number) {
  for (let index = 1; index <= count; index++) {
    const revision = id(3, index),
      root = id(4, index),
      customer = id(5, index),
      project = id(6, index);
    const created = new Date(
      Date.UTC(2026, 10, 1) + index * 86400000,
    ).toISOString();
    mock.raw.push({
      id: revision,
      quotation_number: `QT-${String(index).padStart(3, '0')}`,
      revision_number: 1,
      status: 'issued',
      amount: '1000',
      currency: 'INR',
      customer_name: 'Same display name',
      project_name: 'Fixture project',
    });
    mock.tables.quotation_revisions!.push({
      id: revision,
      organization_id: mock.org,
      quotation_id: root,
      version: 2,
      project_id: project,
      created_at: created,
    });
    mock.tables.quotations!.push({
      id: root,
      organization_id: mock.org,
      quotation_number: `QT-${String(index).padStart(3, '0')}`,
      customer_id: customer,
      created_at: created,
      status: 'issued',
    });
    mock.tables.projects!.push({
      id: project,
      organization_id: mock.org,
      industry_id: 'construction',
    });
    mock.shared.add(revision);
    mock.final[customer] = root;
  }
}
beforeEach(() => {
  mock.raw = [];
  mock.tables = { quotation_revisions: [], quotations: [], projects: [] };
  mock.tableError = '';
  mock.grants = new Set([
    'quotation.view',
    'quotation.create',
    'quotation.edit',
    'quotation.delete',
  ]);
  mock.freshGrants = new Set(mock.grants);
  mock.afterOrg = '';
  mock.pages = [];
  mock.active = 0;
  mock.maxActive = 0;
  mock.alter = undefined;
  mock.shared = new Set();
  mock.final = {};
  mock.marked = {};
  mock.rpcCalls = [];
  mock.queryCalls = [];
  mock.rpcError = '';
  mock.mutate.mockReset();
});

describe('complete quotation directory', () => {
  it('groups revisions across raw pages before paginating distinct quotation roots', async () => {
    populate(31);
    const root = mock.tables.quotations![0]!;
    const original = mock.tables.quotation_revisions![0]!;
    const next = id(3, 100);
    mock.raw.push({
      ...mock.raw[0],
      id: next,
      revision_number: 2,
      status: 'draft',
      amount: '1200',
    });
    mock.tables.quotation_revisions!.push({
      ...original,
      id: next,
      version: 1,
      created_at: '2027-01-01T00:00:00Z',
    });
    const result = await loadQuotationDirectory();
    expect(result.data.records).toHaveLength(31);
    expect(result.data.records[0]?.id).toBe(id(4, 31));
    const record = result.data.records.find((row) => row.id === root.id)!;
    expect(record.latest.row.id).toBe(next);
    expect(record.issued?.row.id).toBe(original.id);
    expect(record.issuedShared).toBe(true);
    const page = selectQuotationDirectory(
      result.data,
      quotationDirectoryQuery({ page: '2' }),
    );
    expect(page.selection).toEqual({
      query: '',
      page: 2,
      viewStatus: '',
      total: 31,
    });
    expect(page.data.records).toHaveLength(6);
    const all = quotationDirectoryProps(page.data, page.selection);
    expect(
      all.props.quotes.find((row) => row.quotation_number === 'QT-001')?.id,
    ).toBe(next);
    const shared = selectQuotationDirectory(
      result.data,
      quotationDirectoryQuery({ q: ' qt-001 ', status: 'shared' }),
    );
    expect(
      quotationDirectoryProps(shared.data, shared.selection).props.quotes[0]
        ?.id,
    ).toBe(original.id);
    expect(mock.pages).toEqual([1, 2]);
    expect(mock.mutate).not.toHaveBeenCalled();
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it('bounds page concurrency and includes Final/share metadata past the first hundred roots', async () => {
    populate(151);
    mock.marked[id(5, 151)] = id(4, 151);
    const { data } = await loadQuotationDirectory();
    expect(mock.maxActive).toBe(4);
    expect(mock.pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(data.records).toHaveLength(151);
    expect(data.finalEligibility[id(4, 151)]).toBe(true);
    expect(data.manualByCustomer[id(5, 151)]).toBe(id(4, 151));
    expect(data.finalEntries).toContainEqual([id(5, 151), id(4, 151)]);
    for (const name of [
      'quotation_shared_revisions',
      'quotation_final_choices',
      'quotation_final_marked',
      'quotation_final_eligible',
    ])
      expect(mock.rpcCalls.filter((call) => call.name === name)).toHaveLength(
        2,
      );
  });

  it('uses canonical customer identity across projects and keeps the server-pinned Final', async () => {
    populate(3);
    mock.tables.quotations![1]!.customer_id = id(5, 1);
    mock.final[id(5, 1)] = id(4, 1);
    mock.marked[id(5, 1)] = id(4, 1);
    const result = await loadQuotations({ searchParams: Promise.resolve({}) });
    expect(result.props.mobileCustomers).toHaveLength(2);
    const customer = result.props.mobileCustomers.find(
      (group) => group.id === id(5, 1),
    )!;
    expect(customer.quotes.map((quote) => quote.revision.quotation_id)).toEqual(
      [id(4, 1), id(4, 2)],
    );
    expect(result.props.manualByCustomer[id(5, 1)]).toBe(id(4, 1));
    expect(
      result.props.cards.find((card) => card.label === 'Clients Quoted')?.value,
    ).toBe('2');
    expect(mock.mutate).not.toHaveBeenCalled();
  });

  it('uses literal number-prefix search, excludes cancelled/superseded candidates and permits empty valid pages', async () => {
    populate(4);
    mock.raw[0]!.quotation_number = 'QT-%_\\001';
    mock.tables.quotations![0]!.quotation_number = 'QT-%_\\001';
    mock.raw[2]!.status = 'cancelled';
    mock.raw[3]!.status = 'superseded';
    const { data } = await loadQuotationDirectory();
    expect(data.records).toHaveLength(2);
    expect(
      selectQuotationDirectory(data, quotationDirectoryQuery({ q: 'qt-%_\\' }))
        .selection.total,
    ).toBe(1);
    expect(
      selectQuotationDirectory(
        data,
        quotationDirectoryQuery({ q: 'Same display name' }),
      ).selection.total,
    ).toBe(0);
    const empty = selectQuotationDirectory(
      data,
      quotationDirectoryQuery({ page: '200' }),
    );
    expect(
      quotationDirectoryProps(empty.data, empty.selection).props,
    ).toMatchObject({ hasMore: false, quotes: [], filter: { page: 200 } });
  });

  it('keeps issued records visible with unavailable sharing metadata and never invents a Final', async () => {
    populate(2);
    mock.raw[1]!.status = 'draft';
    mock.rpcError = 'quotation_shared_revisions';
    const { data } = await loadQuotationDirectory();
    const page = selectQuotationDirectory(
      data,
      quotationDirectoryQuery({ status: 'shared' }),
    );
    const props = quotationDirectoryProps(page.data, page.selection).props;
    expect(props.sharingAvailable).toBe(false);
    expect(props.quotes.map((row) => row.id)).toEqual([id(3, 1)]);
    expect(props.cards.find((card) => card.label === 'Shared')?.value).toBe(
      '—',
    );
    mock.rpcError = 'quotation_final_choices';
    const unavailable = await loadQuotations({
      searchParams: Promise.resolve({}),
    });
    expect(unavailable.props.finalStatusAvailable).toBe(false);
    expect(unavailable.props.finalEntries).toEqual([]);
  });

  it.each(['missing', 'duplicate', 'shifted', 'wrong_page'])(
    'rejects %s raw history instead of advertising a complete inventory',
    async (kind) => {
      populate(51);
      mock.alter = (page) => {
        if (page.page !== 2) return page;
        if (kind === 'missing') page.rows.pop();
        if (kind === 'duplicate') page.rows[0]!.id = mock.raw[0]!.id;
        if (kind === 'shifted') page.total++;
        if (kind === 'wrong_page') page.page++;
        return page;
      };
      await expect(loadQuotationDirectory()).rejects.toThrow(
        'VALIDATION_FAILED',
      );
      expect(mock.queryCalls).toEqual([]);
    },
  );

  it('rejects more than five thousand revisions before fetching more pages', async () => {
    populate(25);
    mock.alter = (page) => ({ ...page, total: 5001 });
    await expect(loadQuotationDirectory()).rejects.toThrow('VALIDATION_FAILED');
    expect(mock.pages).toEqual([1]);
  });

  it('rejects missing and foreign revision mappings, and distinguishes database failures', async () => {
    populate(2);
    const removed = mock.tables.quotation_revisions!.pop()!;
    await expect(loadQuotationDirectory()).rejects.toThrow('VALIDATION_FAILED');
    mock.tables.quotation_revisions!.push({
      ...removed,
      organization_id: id(9, 1),
    });
    await expect(loadQuotationDirectory()).rejects.toThrow('FORBIDDEN');
    mock.tables.quotation_revisions![1] = removed;
    mock.tableError = 'quotation_revisions';
    await expect(loadQuotationDirectory()).rejects.toThrow('INTERNAL_ERROR');
    expect(mock.mutate).not.toHaveBeenCalled();
  });

  it('rechecks scope and permissions before returning the complete data', async () => {
    populate(1);
    mock.freshGrants.delete('quotation.edit');
    await expect(loadQuotationDirectory()).rejects.toThrow('FORBIDDEN');
    mock.freshGrants = new Set(mock.grants);
    mock.afterOrg = id(9, 1);
    await expect(loadQuotationDirectory()).rejects.toThrow('FORBIDDEN');
    mock.afterOrg = '';
    mock.grants.delete('quotation.view');
    mock.pages = [];
    await expect(loadQuotationDirectory()).rejects.toThrow('FORBIDDEN');
    expect(mock.pages).toEqual([]);
  });

  it.each([
    { q: ['one', 'two'] },
    { q: 'line\nbreak' },
    { q: 'x'.repeat(101) },
    { status: 'draft' },
    { unknown: 'value' },
    { page: '0' },
    { page: '201' },
    { page: '-1' },
    { page: '1.5' },
    { page: '1&page=2' },
  ])('rejects unsupported query %j', (query) => {
    expect(() => quotationDirectoryQuery(query)).toThrow(
      'Invalid quotation directory query',
    );
  });

  it('rejects incomplete/projected counts without silently rendering a partial page', async () => {
    populate(31);
    const { data } = await loadQuotationDirectory();
    const page = selectQuotationDirectory(data, quotationDirectoryQuery({}));
    expect(() =>
      quotationDirectoryProps(
        { ...page.data, records: page.data.records.slice(1) },
        page.selection,
      ),
    ).toThrow('complete sync');
    expect(() =>
      selectQuotationDirectory(
        { ...data, directoryComplete: false } as never,
        quotationDirectoryQuery({}),
      ),
    ).toThrow('complete sync');
  });
});
