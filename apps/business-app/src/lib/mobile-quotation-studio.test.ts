import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenantAccessContext } from '@business-os/core';
import { renderQuotationDocument } from '@business-os/core/quotation-document';
import {
  calculateSftEstimate,
  encodeSftEstimate,
} from '@business-os/core/sft-quotation';
import { quotationDocumentFixture } from '../../../../packages/core/src/quotation-document.fixture';

const mock = vi.hoisted(() => {
  const ids = {
    org: '11111111-1111-4111-8111-111111111111',
    user: '22222222-2222-4222-8222-222222222222',
    revision: '33333333-3333-4333-8333-333333333333',
    quotation: '44444444-4444-4444-8444-444444444444',
    project: '55555555-5555-4555-8555-555555555555',
    industry: '66666666-6666-4666-8666-666666666666',
    other: '77777777-7777-4777-8777-777777777777',
  };
  const context = (): TenantAccessContext => ({
    userId: ids.user,
    organizationId: ids.org,
    membershipStatus: 'active',
    entitlements: ['quotation', 'pricing', 'billing', 'projects'],
    grants: [
      'quotation.view',
      'quotation.edit',
      'quotation.override_rate',
      'quotation.share',
      'quotation.create',
      'quotation.discount',
      'pricing.view',
      'contract.view',
      'contract.create',
    ].map((permission) => ({
      permission,
      scope: { kind: 'organization' },
    })),
  });
  return {
    ids,
    context,
    before: context() as TenantAccessContext | null,
    initial: context(),
    revision: {} as Record<string, unknown>,
    root: {} as Record<string, unknown>,
    project: {} as Record<string, unknown>,
    latest: undefined as Record<string, unknown> | null | undefined,
    latestRoot: undefined as Record<string, unknown> | null | undefined,
    missing: new Set<string>(),
    errors: {} as Record<string, { code: string }>,
    items: [] as Array<Record<string, unknown>>,
    alterPage: undefined as
      | undefined
      | ((
          reply: {
            data: Array<Record<string, unknown>>;
            count: number;
            error: { code: string } | null;
          },
          page: number,
        ) => void),
    queries: [] as Array<{
      table: string;
      filters: Array<[string, unknown]>;
      columns: string;
      order: string[];
      range?: [number, number];
    }>,
    reads: {} as Record<string, number>,
    pages: [] as number[],
    active: 0,
    maxActive: 0,
    industryKey: 'construction',
    workflow: { data: [], error: null } as {
      data: unknown;
      error: { code: string } | null;
    },
    organization: vi.fn(),
    user: vi.fn(),
    authorize: vi.fn(),
    rates: vi.fn(),
    packages: vi.fn(),
    industryPackages: vi.fn(),
    handoff: vi.fn(),
    images: vi.fn(),
    rpc: vi.fn(),
    mutate: vi.fn(),
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: async () => mock.before,
}));
vi.mock('@business-os/database/construction-rates', () => ({
  createConstructionRatesRepository: () => ({
    list: mock.rates,
    save: mock.mutate,
  }),
}));
vi.mock('@business-os/database/construction-packages', () => ({
  createConstructionPackagesRepository: () => ({
    list: mock.packages,
    save: mock.mutate,
  }),
}));
vi.mock('@business-os/database/quotation-packages', () => ({
  createQuotationPackagesRepository: () => ({
    list: mock.industryPackages,
    save: mock.mutate,
  }),
}));
vi.mock('../app/dashboard/finance/contract-handoff-data', () => ({
  loadContractHandoff: mock.handoff,
}));
vi.mock('../app/dashboard/quotations/inline-premium-concepts', () => ({
  inlinePremiumConceptImages: mock.images,
}));
vi.mock('../app/dashboard/commercial/service', async () => {
  const { canAccess } = await import('@business-os/auth');
  return {
    commercialServices: async () => ({
      org: mock.ids.org,
      context: { userId: mock.ids.user, organizationId: mock.ids.org },
      allowed: (permission: string, moduleKey: string) =>
        canAccess(mock.initial, {
          organizationId: mock.ids.org,
          permission,
          moduleKey,
        }),
      authorization: {
        requireAuthenticatedUser: mock.user,
        requirePermission: mock.authorize,
      },
      repository: {
        organization: mock.organization,
        industries: async () => [
          {
            id: mock.ids.industry,
            key: mock.industryKey,
            name:
              mock.industryKey === 'construction'
                ? 'Construction'
                : 'Interiors',
          },
        ],
      },
      commercial: { commit: mock.mutate, command: mock.mutate },
      client: {
        rpc: mock.rpc,
        from(table: string) {
          const query: (typeof mock.queries)[number] = {
            table,
            filters: [],
            columns: '',
            order: [],
          };
          mock.queries.push(query);
          const execute = async () => {
            const read = (mock.reads[table] ?? 0) + 1;
            mock.reads[table] = read;
            const error =
              mock.errors[`${table}:${read}`] ?? mock.errors[table] ?? null;
            if (table === 'quotation_items') {
              const page = (query.range?.[0] ?? 0) / 1000;
              mock.pages.push(page);
              mock.maxActive = Math.max(mock.maxActive, ++mock.active);
              try {
                await new Promise((resolve) => setTimeout(resolve, 1));
                const reply = {
                  data: structuredClone(
                    mock.items.slice(page * 1000, (page + 1) * 1000),
                  ),
                  count: mock.items.length,
                  error,
                };
                mock.alterPage?.(reply, page);
                return reply;
              } finally {
                mock.active--;
              }
            }
            const data = mock.missing.has(table)
              ? null
              : table === 'quotation_revisions'
                ? read > 1 && mock.latest !== undefined
                  ? mock.latest
                  : mock.revision
                : table === 'quotations'
                  ? read > 1 && mock.latestRoot !== undefined
                    ? mock.latestRoot
                    : mock.root
                  : table === 'projects'
                    ? mock.project
                    : undefined;
            if (data === undefined)
              throw new Error('Unexpected read: ' + table);
            return { data: structuredClone(data), error };
          };
          const builder = {
            select(columns: string) {
              query.columns = columns;
              return builder;
            },
            eq(field: string, value: unknown) {
              query.filters.push([field, value]);
              return builder;
            },
            order(field: string) {
              query.order.push(field);
              return builder;
            },
            range(first: number, last: number) {
              query.range = [first, last];
              return builder;
            },
            maybeSingle: execute,
            then(
              resolve: (value: unknown) => unknown,
              reject?: (error: unknown) => unknown,
            ) {
              return execute().then(resolve, reject);
            },
            insert: mock.mutate,
            update: mock.mutate,
            delete: mock.mutate,
          };
          return builder;
        },
      },
    }),
  };
});

import { loadQuotationStudio } from '../app/dashboard/quotations/[id]/studio/studio-data';
const { ids } = mock;
const document = quotationDocumentFixture();
function item(index = 1) {
  const line = document.lines[0]!;
  return {
    id: `90000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
    organization_id: ids.org,
    revision_id: ids.revision,
    description: line.description,
    area_snapshot: { name: line.area, sort_order: index },
    optional: false,
    snapshot: {
      snapshot_version: 1,
      line_type: 'manual',
      name: line.name,
      code: 'FROZEN',
      category: 'Saved category',
      quantity: line.quantity,
      unit: { key: 'sqft', label: line.unit },
      calculation: null,
      pricing_input: null,
      customer_specifications: line.specifications,
      original_amount: line.amount,
      effective_amount: line.amount,
      discount: { kind: 'none', value: '0' },
      discount_amount: line.discount,
      final_amount: line.amount,
      minimum_amount: null,
      override: null,
      manual_reason: 'Original saved manual line',
      display_rate: line.rate,
      engine_version: 'saved-version',
    },
  };
}
const handoff = () => ({
  kind: 'prepare-in-project',
  scope: {
    userId: ids.user,
    organizationId: ids.org,
    revisionId: ids.revision,
    quotationId: ids.quotation,
    projectId: ids.project,
    revisionVersion: 7,
    permissions: { view: true, create: true },
  },
});

describe('saved quotation studio loader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.initial = mock.context();
    mock.before = mock.context();
    mock.authorize.mockResolvedValue(mock.context());
    mock.user.mockResolvedValue({ id: ids.user, email: 'owner@example.test' });
    mock.organization.mockResolvedValue({
      id: ids.org,
      name: 'Fixture company',
    });
    mock.revision = {
      id: ids.revision,
      organization_id: ids.org,
      quotation_id: ids.quotation,
      project_id: ids.project,
      version: 7,
      revision_number: document.revision,
      status: 'draft',
      currency: document.currency,
      valid_until: document.valid_until,
      document_snapshot: structuredClone(document.header),
      terms: document.terms,
      customer_notes: document.notes,
      internal_notes: 'Internal note not printed',
      totals: structuredClone(document.totals),
      discount: { kind: 'none', value: '0' },
    };
    mock.root = {
      id: ids.quotation,
      organization_id: ids.org,
      quotation_number: document.number,
      status: 'draft',
    };
    mock.project = {
      id: ids.project,
      organization_id: ids.org,
      industry_id: ids.industry,
      branch_id: null,
      is_sales_prospect: true,
    };
    mock.latest = undefined;
    mock.latestRoot = undefined;
    mock.missing = new Set();
    mock.errors = {};
    mock.items = [item()];
    mock.alterPage = undefined;
    mock.queries = [];
    mock.reads = {};
    mock.pages = [];
    mock.active = 0;
    mock.maxActive = 0;
    mock.industryKey = 'construction';
    mock.workflow = {
      data: [{ stage: 'Existing saved workflow' }],
      error: null,
    };
    mock.rpc.mockImplementation(async (name: string, args: unknown) => {
      expect(name).toBe('organization_industry_workflow_read');
      expect(args).toEqual({ p_org: ids.org, p_industry: mock.industryKey });
      return mock.workflow;
    });
    mock.rates.mockResolvedValue([{ id: 'current-rate', rate: '9999' }]);
    mock.packages.mockResolvedValue([{ id: 'current-package', rate: '9999' }]);
    mock.industryPackages.mockResolvedValue([
      { id: 'current-interior-package' },
    ]);
    mock.handoff.mockResolvedValue(null);
    mock.images.mockImplementation(async (html: string) => html);
    mock.mutate.mockImplementation(() => {
      throw new Error('Loader attempted a mutation');
    });
  });

  it('returns the exact saved scope, rates and totals without applying current pricing or mutating', async () => {
    const value = await loadQuotationStudio(ids.revision);
    expect(value).toMatchObject({
      userId: ids.user,
      organizationId: ids.org,
      data: {
        revisionId: ids.revision,
        quotationId: ids.quotation,
        revisionVersion: 7,
        permissions: { view: true, edit: true, price: true },
        lines: [
          { id: item().id, rate: '2380', amount: '133280', quantity: '56' },
        ],
        total: '133280',
        previewHtml: null,
        rates: [{ id: 'current-rate', rate: '9999' }],
        companyPayments: mock.workflow.data,
      },
    });
    expect(mock.rates).toHaveBeenCalledExactlyOnceWith(ids.org);
    expect(mock.packages).toHaveBeenCalledExactlyOnceWith(ids.org);
    expect(mock.industryPackages).not.toHaveBeenCalled();
    expect(mock.authorize).toHaveBeenCalledExactlyOnceWith(
      ids.org,
      'quotation.view',
      { moduleKey: 'quotation' },
    );
    expect(mock.mutate).not.toHaveBeenCalled();
    for (const query of mock.queries)
      expect(query.filters).toContainEqual(['organization_id', ids.org]);
    expect(
      mock.queries.find((query) => query.table === 'quotation_items'),
    ).toMatchObject({
      filters: [
        ['organization_id', ids.org],
        ['revision_id', ids.revision],
      ],
      order: ['sort_order', 'id'],
      range: [0, 999],
    });
  });

  it('uses the exact official frozen document renderer for a non-construction preview', async () => {
    mock.industryKey = 'interior';
    mock.revision.status = 'issued';
    mock.root.status = 'issued';
    const value = await loadQuotationStudio(ids.revision);
    expect(value?.data.previewHtml).toBe(renderQuotationDocument(document));
    expect(value?.data.previewHtml).toContain('Studio North Interiors');
    expect(value?.data.previewHtml).not.toContain('Internal note not printed');
    expect(mock.images).toHaveBeenCalledTimes(1);
    expect(mock.rates).not.toHaveBeenCalled();
    expect(mock.packages).not.toHaveBeenCalled();
    expect(mock.industryPackages).not.toHaveBeenCalled();
    expect(mock.mutate).not.toHaveBeenCalled();
  });

  it('decodes the saved SFT schedule without replacing it with current package rates', async () => {
    const schedule = calculateSftEstimate({
      rows: [
        {
          name: 'Ground Floor',
          lengthFeet: '20',
          widthFeet: '30',
          ratePerSqft: '1950',
        },
      ],
      materialIds: [],
    });
    mock.items[0]!.description = encodeSftEstimate(schedule);
    const value = await loadQuotationStudio(ids.revision);
    expect(value?.data.existingSft).toEqual(schedule);
    expect(value?.data.lines[0]?.description).toBe(
      '600.00 sq ft · 1 work areas · floor-wise SFT',
    );
    expect(value?.data.existingSft?.rows[0]?.ratePerSqft).toBe('1950');
    expect(value?.data.lines[0]?.rate).toBe('2380');
    expect(value?.data.total).toBe('133280');
    expect(mock.mutate).not.toHaveBeenCalled();
  });

  it.each(['quotation_revisions', 'quotations', 'projects'])(
    'returns absence for a successfully read missing %s',
    async (table) => {
      mock.missing.add(table);
      expect(await loadQuotationStudio(ids.revision)).toBeNull();
      expect(mock.mutate).not.toHaveBeenCalled();
    },
  );

  it.each([
    'quotation_revisions',
    'quotations',
    'projects',
    'quotation_items',
    'quotation_revisions:2',
    'quotations:2',
  ])(
    'rejects transient %s reads instead of reporting an absent saved revision',
    async (table) => {
      mock.errors[table] = { code: '08006' };
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'INTERNAL_ERROR',
      });
    },
  );

  it('rejects an unavailable company workflow instead of replacing it with empty payments', async () => {
    mock.workflow = { data: null, error: { code: '08006' } };
    await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
    });
  });

  it.each(['revision', 'root', 'project', 'item'])(
    'rejects foreign organization rows from %s',
    async (target) => {
      if (target === 'item') mock.items[0]!.organization_id = ids.other;
      else
        mock[target as 'revision' | 'root' | 'project'].organization_id =
          ids.other;
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
  );

  it.each(['id', 'version', 'status'])(
    'rejects invalid raw revision %s before loading the editor',
    async (field) => {
      mock.revision[field] =
        field === 'version' ? 0 : field === 'status' ? 'unknown' : ids.other;
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(mock.rates).not.toHaveBeenCalled();
    },
  );

  it('rejects wrong revision membership and duplicate item IDs', async () => {
    mock.items[0]!.revision_id = ids.other;
    await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    mock.items = [item(), item()];
    await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('requires actual saved header and line schemas', async () => {
    mock.revision.document_snapshot = {};
    await expect(loadQuotationStudio(ids.revision)).rejects.toThrow();
    mock.revision.document_snapshot = structuredClone(document.header);
    mock.items[0]!.snapshot = { ...item().snapshot, final_amount: 'not money' };
    await expect(loadQuotationStudio(ids.revision)).rejects.toThrow();
  });

  it('collects every item through the 5000 cap with no more than four concurrent page reads', async () => {
    mock.items = Array.from({ length: 5000 }, (_, index) => item(index + 1));
    const value = await loadQuotationStudio(ids.revision);
    expect(value?.data.lines).toHaveLength(5000);
    expect(mock.pages).toEqual([0, 1, 2, 3, 4]);
    expect(mock.maxActive).toBe(4);
    expect(value?.data.lines.at(-1)?.id).toBe(item(5000).id);
  });

  it.each([
    'oversized',
    'short first page',
    'short later page',
    'changed total',
    'later read error',
  ])(
    'rejects %s rather than publishing incomplete line data',
    async (failure) => {
      mock.items = Array.from(
        { length: failure === 'oversized' ? 5001 : 1001 },
        (_, index) => item(index + 1),
      );
      mock.alterPage = (reply, page) => {
        if (failure === 'short first page' && page === 0) reply.data.pop();
        if (failure === 'short later page' && page === 1) reply.data = [];
        if (failure === 'changed total' && page === 1) reply.count++;
        if (failure === 'later read error' && page === 1)
          reply.error = { code: '08006' };
      };
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code:
          failure === 'later read error'
            ? 'INTERNAL_ERROR'
            : 'VALIDATION_FAILED',
      });
    },
  );

  it.each(['version', 'revision status', 'root cancellation'])(
    'rejects a shifted %s after the related reads',
    async (change) => {
      if (change === 'root cancellation')
        mock.latestRoot = { ...mock.root, status: 'cancelled' };
      else
        mock.latest = {
          ...mock.revision,
          ...(change === 'version' ? { version: 8 } : { status: 'issued' }),
        };
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    },
  );

  it.each([
    'quotation.view',
    'quotation.edit',
    'quotation.override_rate',
    'pricing.view',
  ])(
    'rejects fresh revoked %s while selected organization remains cached',
    async (permission) => {
      const context = mock.context();
      mock.authorize.mockResolvedValue({
        ...context,
        grants: context.grants.filter(
          (grant) => grant.permission !== permission,
        ),
      });
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
  );

  it.each(['user', 'organization'])(
    'rejects a foreign verified %s',
    async (field) => {
      if (field === 'user') mock.user.mockResolvedValue({ id: ids.other });
      else
        mock.organization.mockResolvedValue({
          id: ids.other,
          name: 'Other company',
        });
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
  );

  it.each([
    'issued',
    'cancelled root',
    'no edit',
    'no override',
    'no pricing',
    'foreign currency',
  ])('does not load construction price editors when %s', async (condition) => {
    if (condition === 'issued') mock.revision.status = 'issued';
    else if (condition === 'cancelled root') mock.root.status = 'cancelled';
    else if (condition === 'foreign currency') mock.revision.currency = 'USD';
    else {
      const permission =
        condition === 'no edit'
          ? 'quotation.edit'
          : condition === 'no override'
            ? 'quotation.override_rate'
            : 'pricing.view';
      mock.initial = {
        ...mock.initial,
        grants: mock.initial.grants.filter(
          (grant) => grant.permission !== permission,
        ),
      };
      mock.authorize.mockResolvedValue(mock.initial);
    }
    expect(
      (await loadQuotationStudio(ids.revision))?.data.permissions.price,
    ).toBe(false);
    expect(mock.rates).not.toHaveBeenCalled();
    expect(mock.packages).not.toHaveBeenCalled();
  });

  it('loads industry packages only for editable authorized non-construction data', async () => {
    mock.industryKey = 'interior';
    expect(
      (await loadQuotationStudio(ids.revision))?.data.industryPackages,
    ).toEqual([{ id: 'current-interior-package' }]);
    expect(mock.industryPackages).toHaveBeenCalledExactlyOnceWith(ids.org);
  });

  it('separates construction, manual interior, and company-package authoring grants', async () => {
    expect(
      (await loadQuotationStudio(ids.revision))?.data.quotationActions,
    ).toEqual({
      customBrand: true,
      interiorLine: false,
      interiorPackage: false,
    });
    mock.industryKey = 'interior';
    mock.revision.currency = 'USD';
    mock.reads = {};
    expect((await loadQuotationStudio(ids.revision))?.data).toMatchObject({
      permissions: { price: false },
      quotationActions: {
        customBrand: false,
        interiorLine: true,
        interiorPackage: true,
      },
    });
    mock.initial = {
      ...mock.initial,
      grants: mock.initial.grants.filter(
        (grant) => grant.permission !== 'pricing.view',
      ),
    };
    mock.authorize.mockResolvedValue(mock.initial);
    mock.reads = {};
    expect(
      (await loadQuotationStudio(ids.revision))?.data.quotationActions,
    ).toEqual({
      customBrand: false,
      interiorLine: true,
      interiorPackage: false,
    });
  });

  it.each(['no override', 'no edit', 'issued', 'cancelled root'])(
    'denies manual and package submissions when %s while keeping saved detail readable',
    async (condition) => {
      mock.industryKey = 'interior';
      if (condition === 'issued') mock.revision.status = 'issued';
      else if (condition === 'cancelled root') mock.root.status = 'cancelled';
      else {
        const permission =
          condition === 'no override'
            ? 'quotation.override_rate'
            : 'quotation.edit';
        mock.initial = {
          ...mock.initial,
          grants: mock.initial.grants.filter(
            (grant) => grant.permission !== permission,
          ),
        };
        mock.authorize.mockResolvedValue(mock.initial);
      }
      expect(
        (await loadQuotationStudio(ids.revision))?.data.quotationActions,
      ).toEqual({
        customBrand: false,
        interiorLine: false,
        interiorPackage: false,
      });
    },
  );

  it('propagates a pricing reader failure without advertising an empty editor', async () => {
    const failure = new Error('catalog unavailable');
    mock.rates.mockRejectedValue(failure);
    await expect(loadQuotationStudio(ids.revision)).rejects.toBe(failure);
  });

  it('accepts the exact issued handoff scope and rejects stale or foreign scopes', async () => {
    mock.revision.status = 'issued';
    mock.handoff.mockResolvedValue(handoff());
    expect(
      (await loadQuotationStudio(ids.revision))?.data.contractHandoff,
    ).toEqual(handoff());
    expect(mock.handoff).toHaveBeenCalledWith(ids.revision);
    for (const field of [
      'userId',
      'organizationId',
      'revisionId',
      'quotationId',
      'projectId',
      'revisionVersion',
    ] as const) {
      const value = handoff();
      if (field === 'revisionVersion') value.scope[field] = 8;
      else value.scope[field] = ids.other;
      mock.handoff.mockResolvedValue(value);
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    }
  });

  it.each(['contract.view', 'contract.create', 'projects entitlement'])(
    'rejects an issued handoff after fresh %s revocation',
    async (permission) => {
      mock.revision.status = 'issued';
      mock.handoff.mockResolvedValue(handoff());
      const context = mock.context();
      mock.authorize.mockResolvedValue({
        ...context,
        grants: context.grants.filter(
          (grant) => grant.permission !== permission,
        ),
        entitlements:
          permission === 'projects entitlement'
            ? context.entitlements.filter((entry) => entry !== 'projects')
            : context.entitlements,
      });
      await expect(loadQuotationStudio(ids.revision)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
  );
});
