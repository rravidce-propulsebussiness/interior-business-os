import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
  type OperationStockAction,
} from './operation-stock-types';
import { stockContext, stockIds } from './operation-stock.test-fixtures';
const m = vi.hoisted(() => ({
  organization: vi.fn(),
  allowed: vi.fn(),
  load: vi.fn(),
  balance: vi.fn(),
  search: vi.fn(),
  options: vi.fn(),
  services: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: m.organization,
  pageServices: async () => ({ client: {} }),
}));
vi.mock('@business-os/database/operations', () => ({
  createOperationsRepository: () => ({ search: m.search, options: m.options }),
}));
vi.mock('./access', () => ({ canUseOperations: m.allowed }));
vi.mock('./service', () => ({ operationsServices: m.services }));
vi.mock('./mobile-operation-stock-workspace', () => ({
  loadOperationStockWorkspace: m.load,
  loadOperationStockBalances: m.balance,
}));
vi.mock('./operation-inspection-data', () => ({
  loadOperationInspectionContext: vi.fn(),
}));
vi.mock('./operation-structure-data', () => ({
  loadOperationStructureContext: vi.fn(),
}));
vi.mock('./operation-plan-data', () => ({ loadOperationPlanContext: vi.fn() }));
vi.mock('./operation-handover-data', () => ({
  loadOperationHandoverContext: vi.fn(),
}));
vi.mock('./operation-request-data', () => ({
  loadOperationRequestContext: vi.fn(),
}));
vi.mock('./milestone-command-data', () => ({ loadMilestoneCommand: vi.fn() }));
vi.mock('./site-note-command-data', () => ({ loadSiteNoteCommand: vi.fn() }));
vi.mock('./task-progress-command-data', () => ({
  loadTaskProgressCommand: vi.fn(),
}));
vi.mock('./command-view', () => ({ OperationCommandView: () => null }));
vi.mock('./operation-stock-scope-chooser', () => ({
  OperationStockScopeChooser: () => null,
}));
vi.mock('./stock-balance-view', () => ({ StockBalancesView: () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw Error('not found');
  },
}));
import CommandPage from './command/[action]/page';
import StockPage from './stock/page';
import { OperationCommandView } from './command-view';
import { OperationStockScopeChooser } from './operation-stock-scope-chooser';
import { StockBalancesView } from './stock-balance-view';
type CommandProps = {
  action: OperationStockAction;
  project?: string;
  initial: Record<string, unknown>;
  stockWorkspace: ReturnType<typeof stockContext>;
};
const query = (values: unknown) =>
  Promise.resolve(
    values as Awaited<Parameters<typeof CommandPage>[0]['searchParams']>,
  );
const command = (
  action: OperationStockAction = 'stock_transfer',
  values: unknown = { project: stockIds.project },
) =>
  CommandPage({
    params: Promise.resolve({ action }),
    searchParams: query(values),
  });
const balances = (values: unknown = { project: stockIds.project }) =>
  StockPage({ searchParams: query(values) });
beforeEach(() => {
  vi.resetAllMocks();
  m.organization.mockResolvedValue({
    userId: stockIds.actor,
    organizationId: stockIds.organization,
  });
  m.allowed.mockReturnValue(true);
  m.load.mockImplementation(async (_user, _org, project) =>
    stockContext(project),
  );
  m.options.mockResolvedValue({
    rows: [{ id: stockIds.project, label: 'Current project' }],
    has_more: false,
  });
  m.balance.mockImplementation(async (_user, _org, projectId, page) => ({
    organizationId: stockIds.organization,
    actorId: stockIds.actor,
    projectId,
    access: { schemaVersion: 1, complete: true, view: true },
    result: { rows: [], page, total: 0 },
    canConsume: projectId !== null,
  }));
});
describe('hosted stock commands', () => {
  it.each(OPERATION_STOCK_ACTIONS)(
    'opens %s with a scope-specific source and independent saved identity',
    async (action) => {
      const result = (await command(action, {
        project: stockIds.project,
        draft: stockIds.preparation,
      })) as ReactElement<CommandProps>;
      expect(result.type).toBe(OperationCommandView);
      expect(result.props.initial).toEqual({
        project_id: stockIds.project,
        draft_id: stockIds.preparation,
      });
      expect(result.props.stockWorkspace).toEqual(stockContext());
      expect(m.load).toHaveBeenCalledExactlyOnceWith(
        stockIds.actor,
        stockIds.organization,
        stockIds.project,
      );
      expect(m.search).not.toHaveBeenCalled();
      expect(m.services).not.toHaveBeenCalled();
    },
  );
  it.each(OPERATION_STOCK_COMPANY_ACTIONS)(
    'preserves null company scope for %s without inventing a project',
    async (action) => {
      const result = (await command(action, {
        scope: 'company',
        draft: stockIds.preparation,
      })) as ReactElement<CommandProps>;
      expect(result.props.initial).toEqual({
        project_id: null,
        draft_id: stockIds.preparation,
      });
      expect(result.props.project).toBeUndefined();
      expect(result.props.stockWorkspace.projectId).toBeNull();
      expect(m.load).toHaveBeenCalledExactlyOnceWith(
        stockIds.actor,
        stockIds.organization,
        null,
      );
    },
  );
  it.each(
    OPERATION_STOCK_ACTIONS.filter(
      (action) =>
        !(OPERATION_STOCK_COMPANY_ACTIONS as readonly string[]).includes(
          action,
        ),
    ),
  )('does not allow company scope for %s', async (action) => {
    await expect(command(action, { scope: 'company' })).rejects.toThrow(
      'not found',
    );
    expect(m.load).not.toHaveBeenCalled();
  });
  it('keeps unscoped navigation within the canonical search and page boundaries', async () => {
    const value = 'x'.repeat(100),
      result = (await command('stock_count', {
        query: value,
        page: '10000',
      })) as ReactElement<{
        action: string;
        companyAvailable: boolean;
        page: number;
      }>;
    expect(result.type).toBe(OperationStockScopeChooser);
    expect(result.props).toMatchObject({
      action: 'stock_count',
      companyAvailable: true,
      page: 10000,
    });
    expect(m.options).toHaveBeenCalledExactlyOnceWith(
      'projects',
      undefined,
      value,
      10000,
    );
    expect(m.load).not.toHaveBeenCalled();
  });
  it('does not list project labels without execution.view or offer company scope without inventory.view_all', async () => {
    m.allowed.mockImplementation((_context, p) => p === 'inventory.view');
    const result = (await command('stock_transfer', {})) as ReactElement<{
      projects: unknown[];
      companyAvailable: boolean;
    }>;
    expect(result.type).toBe(OperationStockScopeChooser);
    expect(result.props.projects).toEqual([]);
    expect(result.props.companyAvailable).toBe(false);
    expect(m.options).not.toHaveBeenCalled();
    expect(m.load).not.toHaveBeenCalled();
  });
  it.each([
    { project: '' },
    { project: ['x'] },
    { project: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
    { project: stockIds.project, scope: 'company' },
    { project: stockIds.project, id: stockIds.original },
    { project: stockIds.project, plan: stockIds.original },
    { project: stockIds.project, query: '' },
    { project: stockIds.project, page: '1' },
    { project: stockIds.project, draft: '' },
    { project: stockIds.project, draft: [stockIds.preparation] },
    { project: stockIds.project, unknown: 'x' },
    { draft: stockIds.preparation },
    { scope: '' },
    { scope: ['company'] },
    { scope: 'all' },
    { query: 'x'.repeat(101) },
    { page: '0' },
    { page: '10001' },
    { page: '01' },
    { page: '' },
  ])(
    'rejects ambiguous stock selectors %# before reading source or inventory',
    async (q) => {
      await expect(command('stock_transfer', q)).rejects.toThrow('not found');
      expect(m.load).not.toHaveBeenCalled();
      expect(m.search).not.toHaveBeenCalled();
      expect(m.options).not.toHaveBeenCalled();
    },
  );
  it('keeps independent current read when full authoring source is unavailable', async () => {
    const context = stockContext();
    context.access.complete = false;
    context.access.submit = false;
    context.bases = [];
    m.load.mockResolvedValue(context);
    const result = (await command()) as ReactElement<CommandProps>;
    expect(result.props.stockWorkspace).toEqual(context);
    m.load.mockResolvedValue(null);
    await expect(command()).rejects.toThrow('not found');
  });
  it('requires a current account and inventory read before stock commands or navigation', async () => {
    m.organization.mockResolvedValue(null);
    await expect(command()).rejects.toThrow('not found');
    m.organization.mockResolvedValue({
      userId: stockIds.actor,
      organizationId: stockIds.organization,
    });
    m.allowed.mockReturnValue(false);
    await expect(command('stock_transfer', {})).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
    expect(m.options).not.toHaveBeenCalled();
  });
});
describe('hosted balance pages', () => {
  it('loads the exact project page and independently obtains inline authoring source', async () => {
    const result = (await balances({
      project: stockIds.project,
      page: '10000',
    })) as ReactElement<{
      project?: string;
      result: { page: number };
      stockWorkspace: ReturnType<typeof stockContext> | null;
    }>;
    expect(result.type).toBe(StockBalancesView);
    expect(result.props.result.page).toBe(10000);
    expect(result.props.stockWorkspace?.projectId).toBe(stockIds.project);
    expect(m.balance).toHaveBeenCalledExactlyOnceWith(
      stockIds.actor,
      stockIds.organization,
      stockIds.project,
      10000,
    );
    expect(m.load).toHaveBeenCalledExactlyOnceWith(
      stockIds.actor,
      stockIds.organization,
      stockIds.project,
    );
  });
  it('keeps unfiltered balances separate from company authoring', async () => {
    const result = (await balances({})) as ReactElement<{
      project?: string;
      stockWorkspace: null;
      canConsume: boolean;
    }>;
    expect(result.props.project).toBeUndefined();
    expect(result.props.stockWorkspace).toBeNull();
    expect(result.props.canConsume).toBe(false);
    expect(m.balance).toHaveBeenCalledExactlyOnceWith(
      stockIds.actor,
      stockIds.organization,
      null,
      1,
    );
    expect(m.load).not.toHaveBeenCalled();
  });
  it('preserves an independently authorized balance read when the authoring source fetch fails', async () => {
    m.load.mockRejectedValue(Error('Authoring source unavailable'));
    const result = (await balances()) as ReactElement<{
      stockWorkspace: null;
      result: { rows: unknown[] };
    }>;
    expect(result.type).toBe(StockBalancesView);
    expect(result.props.stockWorkspace).toBeNull();
    expect(result.props.result.rows).toEqual([]);
  });
  it.each([
    { project: '' },
    { project: [stockIds.project] },
    { scope: 'company' },
    { page: '0' },
    { page: '10001' },
    { page: '01' },
    { page: ['1', '2'] },
    { project: stockIds.project, draft: stockIds.preparation },
  ])('rejects malformed balance route %# before private reads', async (q) => {
    await expect(balances(q)).rejects.toThrow('not found');
    expect(m.balance).not.toHaveBeenCalled();
    expect(m.load).not.toHaveBeenCalled();
  });
  it('does not display a revoked balance page or treat its failure as an empty successful read', async () => {
    m.balance.mockResolvedValue(null);
    await expect(balances()).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
    m.balance.mockRejectedValue(Error('Balances unavailable'));
    await expect(balances()).rejects.toThrow('Balances unavailable');
  });
});

vi.mock('./mobile-operation-snag-workspace', () => ({
  loadOperationSnagWorkspace: vi.fn(() => {
    throw Error('Unrelated stock route invoked snag source');
  }),
}));
