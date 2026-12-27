import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  stockContext,
  stockIds,
} from '../app/dashboard/operations/operation-stock.test-fixtures';
import {
  operationStockBalanceRoute,
  operationStockBalancesSchema,
  operationStockScopesSchema,
} from '../app/dashboard/operations/operation-stock-navigation';
const mock = vi.hoisted(() => ({
  account: vi.fn(),
  fresh: vi.fn(),
  source: vi.fn(),
  allowed: vi.fn(),
  repository: vi.fn(),
  options: vi.fn(),
  balances: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.account,
  serverServices: async () => ({
    client: {},
    authorization: { requireOrganizationMembership: mock.fresh },
  }),
}));
vi.mock('@business-os/database/operations', () => ({
  createOperationsRepository: mock.repository,
}));
vi.mock('../app/dashboard/operations/access', () => ({
  canUseOperations: mock.allowed,
}));
vi.mock('../app/dashboard/operations/operation-stock-data', () => ({
  loadOperationStockContext: mock.source,
}));
import {
  loadOperationStockWorkspace,
  loadOperationStockScopes,
  loadOperationStockBalances,
} from '../app/dashboard/operations/mobile-operation-stock-workspace';
const {
  actor: user,
  organization: org,
  project,
  request: member,
  lot,
  warehouse,
  variant,
} = stockIds;
function account() {
  return {
    userId: user,
    organizationId: org,
    membershipId: member,
    membershipStatus: 'active',
    roles: [{ id: stockIds.package, name: 'Stock manager', branchId: null }],
    grants: [
      { permission: 'inventory.view', scope: { kind: 'organization' } },
      { permission: 'inventory.consume', scope: { kind: 'organization' } },
    ],
    entitlements: ['projects', 'purchasing'],
  };
}
const row = () => ({
  location_id: warehouse,
  lot_id: lot,
  variant_id: variant,
  location: 'Central warehouse',
  material: '  exact material 🧱  ',
  unit: 'm2',
  available: '123456789012345678901234.123456',
});
const balanceResult = (page = 1) => ({
  rows: [row()],
  total: 41,
  page,
  page_size: 25,
});
const load = (projectId: string | null = project) =>
  loadOperationStockWorkspace(user, org, projectId);
const directory = () => loadOperationStockScopes(user, org);
const balances = (projectId: string | null = project, page = 1) =>
  loadOperationStockBalances(user, org, projectId, page);
beforeEach(() => {
  vi.resetAllMocks();
  mock.account.mockResolvedValue(account());
  mock.fresh.mockResolvedValue(account());
  mock.allowed.mockReturnValue(true);
  mock.source.mockImplementation(async (_org, projectId) =>
    stockContext(projectId),
  );
  mock.repository.mockReturnValue({
    options: mock.options,
    balances: mock.balances,
  });
  mock.options.mockResolvedValue({
    rows: [{ id: project, label: 'Project one' }],
    page: 1,
    has_more: false,
  });
  mock.balances.mockImplementation(async (_project, page) =>
    balanceResult(page),
  );
});
describe('independent stock source authority', () => {
  it.each([project, null])(
    'retains scope %s without a navigation or authoring permission shortcut',
    async (projectId) => {
      const result = await load(projectId);
      expect(result).toEqual(stockContext(projectId));
      expect(mock.source).toHaveBeenCalledExactlyOnceWith(org, projectId);
      expect(mock.allowed).not.toHaveBeenCalled();
      expect(mock.repository).not.toHaveBeenCalled();
      expect(mock.fresh).toHaveBeenCalledExactlyOnceWith(org);
    },
  );
  it('keeps current read when complete authoring data is unavailable and closes after read revocation', async () => {
    const context = stockContext(),
      incomplete = {
        ...context,
        access: { ...context.access, complete: false, submit: false },
        authorityContext: null,
        bases: [],
        choices: Object.fromEntries(
          Object.keys(context.choices).map((key) => [key, null]),
        ),
        reason: 'Current sources unavailable.',
      };
    mock.source.mockResolvedValue(incomplete);
    expect(await load()).toEqual(incomplete);
    mock.source.mockResolvedValue({
      ...incomplete,
      access: { ...incomplete.access, view: false },
    });
    expect(await load()).toBeNull();
  });
  it.each(['actorId', 'organizationId', 'projectId'] as const)(
    'rejects substituted source %s',
    async (key) => {
      const source = stockContext();
      source[key] = stockIds.preparation;
      mock.source.mockResolvedValue(source);
      expect(await load()).toBeNull();
    },
  );
  it('does not treat an unfiltered stock read as company authoring or a mismatched tagged scope', async () => {
    mock.source.mockResolvedValue({
      ...stockContext(null),
      projectId: project,
    });
    expect(await load()).toBeNull();
    mock.source.mockResolvedValue({
      ...stockContext(),
      scope: { kind: 'company', projectId: null },
    });
    expect(await load()).toBeNull();
  });
  it.each([
    'invalid',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    project + ':all',
  ])(
    'rejects malformed scope %s before account or source access',
    async (id) => {
      expect(await load(id)).toBeNull();
      expect(mock.account).not.toHaveBeenCalled();
      expect(mock.source).not.toHaveBeenCalled();
    },
  );
});
it.each(['user', 'organization', 'missing'])(
  'rejects initial %s authority across all independent stock loaders',
  async (change) => {
    const before = account();
    if (change === 'user') before.userId = stockIds.preparation;
    if (change === 'organization') before.organizationId = stockIds.preparation;
    mock.account.mockResolvedValue(change === 'missing' ? null : before);
    expect(await load()).toBeNull();
    expect(await directory()).toBeNull();
    expect(await balances()).toBeNull();
    expect(mock.source).not.toHaveBeenCalled();
    expect(mock.repository).not.toHaveBeenCalled();
  },
);
it.each([
  'user',
  'organization',
  'membership',
  'status',
  'roles',
  'grants',
  'entitlements',
  'signed-out',
])(
  'holds %s change during source, navigation and balance loading',
  async (change) => {
    const after = account();
    if (change === 'user') after.userId = stockIds.preparation;
    if (change === 'organization') after.organizationId = stockIds.preparation;
    if (change === 'membership') after.membershipId = stockIds.preparation;
    if (change === 'status') after.membershipStatus = 'suspended';
    if (change === 'roles') after.roles = [];
    if (change === 'grants') after.grants = [];
    if (change === 'entitlements') after.entitlements = [];
    mock.fresh.mockResolvedValue(change === 'signed-out' ? null : after);
    expect(await load()).toBeNull();
    expect(await directory()).toBeNull();
    expect(await balances()).toBeNull();
  },
);
it('accepts equivalent reordered authority without changing captured sources', async () => {
  const after = account();
  after.grants.reverse();
  after.entitlements.reverse();
  mock.fresh.mockResolvedValue(after);
  expect(await load()).toEqual(stockContext());
  expect(await directory()).not.toBeNull();
  expect(await balances()).not.toBeNull();
});
describe('stock navigation choices', () => {
  it('reads all existing project pages and keeps company as an explicit separate scope', async () => {
    mock.options
      .mockResolvedValueOnce({
        rows: [{ id: project, label: 'One' }],
        page: 1,
        has_more: true,
      })
      .mockResolvedValueOnce({
        rows: [{ id: stockIds.preparation, label: 'Two' }],
        page: 2,
        has_more: false,
      });
    expect((await directory())?.scopes).toEqual([
      { scope: { kind: 'company', projectId: null }, label: 'Company stock' },
      { scope: { kind: 'project', projectId: project }, label: 'One' },
      {
        scope: { kind: 'project', projectId: stockIds.preparation },
        label: 'Two',
      },
    ]);
    expect(mock.options.mock.calls).toEqual([
      ['projects', undefined, '', 1],
      ['projects', undefined, '', 2],
    ]);
    expect(mock.source).not.toHaveBeenCalled();
  });
  it('requires inventory read but not a stock write permission', async () => {
    mock.allowed.mockImplementation((_context, p) => p !== 'inventory.view');
    expect(await directory()).toBeNull();
    expect(await balances()).toBeNull();
    expect(mock.repository).not.toHaveBeenCalled();
  });
  it('does not expose company scope without inventory.view_all', async () => {
    mock.allowed.mockImplementation(
      (_context, p) => p !== 'inventory.view_all',
    );
    expect((await directory())?.scopes).toEqual([
      { scope: { kind: 'project', projectId: project }, label: 'Project one' },
    ]);
  });
  it('keeps company-only navigation without borrowing execution project visibility', async () => {
    mock.allowed.mockImplementation((_context, p) => p !== 'execution.view');
    expect((await directory())?.scopes).toEqual([
      { scope: { kind: 'company', projectId: null }, label: 'Company stock' },
    ]);
    expect(mock.repository).not.toHaveBeenCalled();
  });
  it('retains an authorized empty directory when neither navigation grant exists', async () => {
    mock.allowed.mockImplementation((_context, p) => p === 'inventory.view');
    expect((await directory())?.scopes).toEqual([]);
    expect(mock.options).not.toHaveBeenCalled();
  });
  it.each([
    'duplicate',
    'wrong-page',
    'empty-next',
    'invalid-id',
    'empty-label',
    'extra-fields',
    'too-many-rows',
  ])('holds a %s project directory', async (kind) => {
    const first = { id: project, label: 'One' };
    let page: unknown = { rows: [first], page: 1, has_more: false };
    if (kind === 'duplicate')
      page = { rows: [first, first], page: 1, has_more: false };
    if (kind === 'wrong-page')
      page = { rows: [first], page: 2, has_more: false };
    if (kind === 'empty-next') page = { rows: [], page: 1, has_more: true };
    if (kind === 'invalid-id')
      page = { rows: [{ ...first, id: 'unknown' }], page: 1, has_more: false };
    if (kind === 'empty-label')
      page = { rows: [{ ...first, label: '' }], page: 1, has_more: false };
    if (kind === 'extra-fields')
      page = {
        rows: [{ ...first, customer: 'Private' }],
        page: 1,
        has_more: false,
      };
    if (kind === 'too-many-rows')
      page = {
        rows: Array.from({ length: 26 }, () => first),
        page: 1,
        has_more: false,
      };
    mock.options.mockResolvedValue(page);
    await expect(directory()).rejects.toThrow();
    expect(mock.fresh).not.toHaveBeenCalled();
  });
  it('holds duplicate identities across pages and directories beyond the complete 250-project bound', async () => {
    mock.options
      .mockResolvedValueOnce({
        rows: [{ id: project, label: 'One' }],
        page: 1,
        has_more: true,
      })
      .mockResolvedValueOnce({
        rows: [{ id: project, label: 'One' }],
        page: 2,
        has_more: false,
      });
    await expect(directory()).rejects.toThrow(/complete stock scope directory/);
    mock.options
      .mockReset()
      .mockImplementation(async (_kind, _project, _query, page) => ({
        rows: Array.from({ length: 25 }, (_, i) => ({
          id:
            '00000000-0000-4000-8000-' +
            String((page - 1) * 25 + i).padStart(12, '0'),
          label: 'Project',
        })),
        page,
        has_more: true,
      }));
    await expect(directory()).rejects.toThrow(/complete stock scope directory/);
    expect(mock.options).toHaveBeenCalledTimes(11);
  });
});
describe('paged canonical balance reads', () => {
  it('preserves precise string quantities and historical labels without granting movement authority', async () => {
    const before = balanceResult(10000);
    mock.balances.mockResolvedValue(before);
    const page = await balances(project, 10000);
    expect(page?.result).toEqual({ rows: before.rows, total: 41, page: 10000 });
    expect(page?.canConsume).toBe(true);
    expect(mock.balances).toHaveBeenCalledExactlyOnceWith(project, 10000);
    expect(mock.source).not.toHaveBeenCalled();
    expect(before.rows[0]!.available).toBe('123456789012345678901234.123456');
  });
  it('uses the existing unfiltered RLS read for null while retaining no inline consumption grant', async () => {
    const page = await balances(null, 2);
    expect(mock.balances).toHaveBeenCalledExactlyOnceWith(undefined, 2);
    expect(page).toMatchObject({
      projectId: null,
      canConsume: false,
      result: { page: 2 },
    });
    expect(mock.source).not.toHaveBeenCalled();
  });
  it('keeps authorized balances readable without inventory.consume', async () => {
    mock.allowed.mockImplementation((_c, p) => p !== 'inventory.consume');
    expect((await balances())?.canConsume).toBe(false);
  });
  it.each([0, -1, 10001, 1.5, NaN])(
    'rejects page %s before private reads',
    async (page) => {
      expect(await balances(project, page)).toBeNull();
      expect(mock.account).not.toHaveBeenCalled();
    },
  );
  it.each(['page', 'page-size', 'duplicate', 'precision', 'extra', 'capacity'])(
    'rejects a malformed %s balance page without silently dropping data',
    async (kind) => {
      const value: Record<string, unknown> = balanceResult();
      if (kind === 'page') value.page = 2;
      if (kind === 'page-size') value.page_size = 50;
      if (kind === 'duplicate') value.rows = [row(), row()];
      if (kind === 'precision')
        value.rows = [{ ...row(), available: 123.123456 }];
      if (kind === 'extra') value.rows = [{ ...row(), cost: '999' }];
      if (kind === 'capacity')
        value.rows = [{ ...row(), material: '🧱'.repeat(270000) }];
      mock.balances.mockResolvedValue(value);
      await expect(balances()).rejects.toThrow();
    },
  );
  it('keeps empty pages distinct from failed reads', async () => {
    mock.balances.mockResolvedValue({
      rows: [],
      total: 0,
      page: 1,
      page_size: 25,
    });
    expect((await balances())?.result).toEqual({ rows: [], total: 0, page: 1 });
    mock.balances.mockRejectedValue(Error('Balances unavailable'));
    await expect(balances()).rejects.toThrow('Balances unavailable');
  });
});
it('parses only exact balance routes and never turns a company selector into a project scope', () => {
  const prefix = 'https://example.test/dashboard/operations/stock';
  expect(operationStockBalanceRoute(prefix)).toEqual({
    projectId: null,
    page: 1,
    module: 'operation-stock-balances:all:1',
  });
  expect(
    operationStockBalanceRoute(prefix + '?project=' + project + '&page=10000'),
  ).toEqual({
    projectId: project,
    page: 10000,
    module: 'operation-stock-balances:' + project + ':10000',
  });
  for (const suffix of [
    '?scope=company',
    '?project=',
    '?project=' + project + '&project=' + project,
    '?page=01',
    '?page=0',
    '?page=10001',
    '?page=1&page=2',
    '?page=',
    '?stock=1',
    '#edit',
    '?draft=' + stockIds.preparation,
  ])
    expect(operationStockBalanceRoute(prefix + suffix)).toBeNull();
  expect(
    operationStockBalanceRoute(
      'https://user:pass@example.test/dashboard/operations/stock',
    ),
  ).toBeNull();
});
it('keeps navigation and balance payloads strict and separate', async () => {
  const page = await balances();
  expect(
    operationStockBalancesSchema.safeParse({ ...page, source: stockContext() })
      .success,
  ).toBe(false);
  expect(
    operationStockBalancesSchema.safeParse({
      ...page,
      projectId: null,
      canConsume: true,
    }).success,
  ).toBe(false);
  const nav = await directory();
  expect(
    operationStockScopesSchema.safeParse({ ...nav, canSubmit: true }).success,
  ).toBe(false);
});
