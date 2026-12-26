import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPERATION_SNAG_ACTIONS,
  type OperationSnagAction,
} from './operation-snag-types';
import { snagContext, snagIds } from './operation-snag.test-fixtures';
const m = vi.hoisted(() => ({
  organization: vi.fn(),
  allowed: vi.fn(),
  load: vi.fn(),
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
vi.mock('./mobile-operation-snag-workspace', () => ({
  loadOperationSnagWorkspace: m.load,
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
vi.mock('./operation-snag-project-chooser', () => ({
  OperationSnagProjectChooser: () => null,
}));
vi.mock('./register-view', () => ({
  RecordView: () => null,
  RegisterView: () => null,
}));
vi.mock('./site-form', () => ({ SiteForm: () => null }));
vi.mock('./mobile-operation-stock-workspace', () => ({
  loadOperationStockWorkspace: vi.fn(() => {
    throw Error('unrelated stock source');
  }),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw Error('not found');
  },
}));
import CommandPage from './command/[action]/page';
import OperationDetail from './[entity]/[id]/page';
import OperationsList from './[entity]/page';
import { RecordView, RegisterView } from './register-view';
import { OperationCommandView } from './command-view';
import { OperationSnagProjectChooser } from './operation-snag-project-chooser';

type Props = {
  action: string;
  project?: string;
  initial: Record<string, unknown>;
  snagWorkspace: ReturnType<typeof snagContext>;
};
const query = (values: unknown) =>
  Promise.resolve(
    values as Awaited<Parameters<typeof CommandPage>[0]['searchParams']>,
  );
const command = (
  action: OperationSnagAction = 'snag_create',
  values: unknown = { project: snagIds.project },
) =>
  CommandPage({
    params: Promise.resolve({ action }),
    searchParams: query(values),
  });
beforeEach(() => {
  vi.resetAllMocks();
  m.organization.mockResolvedValue({
    userId: snagIds.actor,
    organizationId: snagIds.organization,
  });
  m.allowed.mockReturnValue(true);
  m.load.mockImplementation(async () => snagContext());
  m.options.mockResolvedValue({
    rows: [{ id: snagIds.project, label: 'Current project' }],
    has_more: false,
  });
  m.search.mockResolvedValue({ rows: [snagContext().records[0]!.record] });
  m.services.mockResolvedValue({
    context: { userId: snagIds.actor, organizationId: snagIds.organization },
    operations: { search: m.search },
    allowed: () => true,
  });
});
describe('hosted snag entry boundaries', () => {
  it.each(OPERATION_SNAG_ACTIONS)(
    'opens %s only with its own current scoped source',
    async (action) => {
      const create = action === 'snag_create';
      const result = (await command(action, {
        project: snagIds.project,
        ...(create ? { draft: snagIds.creation } : { id: snagIds.record }),
      })) as ReactElement<Props>;
      expect(result.type).toBe(OperationCommandView);
      expect(result.props.action).toBe(action);
      expect(result.props.initial).toEqual({
        project_id: snagIds.project,
        ...(create ? { draft_id: snagIds.creation } : { id: snagIds.record }),
      });
      expect(result.props.snagWorkspace).toEqual(snagContext());
      expect(m.load).toHaveBeenCalledExactlyOnceWith(
        snagIds.actor,
        snagIds.organization,
        snagIds.project,
      );
      if (create) expect(m.search).not.toHaveBeenCalled();
      else
        expect(m.search).toHaveBeenCalledExactlyOnceWith('project_snags', {
          id: snagIds.record,
        });
      expect(m.services).not.toHaveBeenCalled();
    },
  );
  it('resolves an id-only record link through its exact canonical row without inventing a project', async () => {
    const result = (await command('snag_verified', {
      id: snagIds.record,
    })) as ReactElement<Props>;
    expect(result.props.project).toBe(snagIds.project);
    expect(result.props.initial).toEqual({
      project_id: snagIds.project,
      id: snagIds.record,
    });
  });
  it.each(['missing', 'wrong-id', 'wrong-project'])(
    'holds a %s record before loading its source',
    async (kind) => {
      const row = snagContext().records[0]!.record;
      m.search.mockResolvedValue({
        rows:
          kind === 'missing'
            ? []
            : [
                {
                  ...row,
                  ...(kind === 'wrong-id'
                    ? { id: snagIds.peer }
                    : { project_id: snagIds.peer }),
                },
              ],
      });
      await expect(
        command('snag_assign', {
          id: snagIds.record,
          project: snagIds.project,
        }),
      ).rejects.toThrow('not found');
      expect(m.load).not.toHaveBeenCalled();
    },
  );
  it('keeps the creation chooser within exact canonical search and page boundaries', async () => {
    const term = 'x'.repeat(100);
    const result = (await command('snag_create', {
      query: term,
      page: '10000',
    })) as ReactElement;
    expect(result.type).toBe(OperationSnagProjectChooser);
    expect(m.options).toHaveBeenCalledExactlyOnceWith(
      'projects',
      undefined,
      term,
      10000,
    );
    expect(m.load).not.toHaveBeenCalled();
  });
  it.each([
    { query: 'x'.repeat(101) },
    { page: '0' },
    { page: '10001' },
    { page: '01' },
    { page: ['1', '2'] },
    { project: [snagIds.project, snagIds.project] },
    { scope: 'company' },
    { project: snagIds.project, plan: snagIds.record },
    { project: snagIds.project, predecessor: snagIds.record },
    { project: snagIds.project, id: snagIds.record },
    { draft: snagIds.creation },
    { project: snagIds.project, draft: 'invalid' },
    { project: snagIds.project, query: 'no' },
    { project: snagIds.project, page: '1' },
    { project: snagIds.project, unknown: 'x' },
  ])('rejects ambiguous creation route %j', async (values) => {
    await expect(command('snag_create', values)).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
    expect(m.options).not.toHaveBeenCalled();
  });
  it.each([
    { project: snagIds.project },
    { id: 'invalid' },
    { id: snagIds.record, draft: snagIds.creation },
    { id: snagIds.record, query: 'x' },
    { id: snagIds.record, scope: 'company' },
  ])('rejects incomplete record route %j', async (values) => {
    await expect(command('snag_closed', values)).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
    expect(m.search).not.toHaveBeenCalled();
  });
  it('requires execution directory access only for unscoped navigation', async () => {
    m.allowed.mockImplementation(
      (_context, permission) => permission !== 'execution.view',
    );
    await expect(command('snag_create', {})).rejects.toThrow('not found');
    expect(m.options).not.toHaveBeenCalled();
    expect(
      (
        (await command('snag_create', {
          project: snagIds.project,
        })) as ReactElement<Props>
      ).props.snagWorkspace,
    ).toEqual(snagContext());
  });
  it.each(['signed-out', 'read-denied', 'source-revoked'])(
    'holds %s current snag access',
    async (kind) => {
      if (kind === 'signed-out') m.organization.mockResolvedValue(null);
      if (kind === 'read-denied') m.allowed.mockReturnValue(false);
      if (kind === 'source-revoked') m.load.mockResolvedValue(null);
      await expect(command()).rejects.toThrow('not found');
    },
  );
  it('loads the shared typed actions for a canonical snag detail', async () => {
    const result = (await OperationDetail({
      params: Promise.resolve({ entity: 'project_snags', id: snagIds.record }),
    })) as ReactElement<{ snagWorkspace: unknown }>;
    expect(result.type).toBe(RecordView);
    expect(result.props.snagWorkspace).toEqual(snagContext());
    expect(m.load).toHaveBeenCalledExactlyOnceWith(
      snagIds.actor,
      snagIds.organization,
      snagIds.project,
    );
  });
  it('loads creation source for the existing project-filtered register without adding a duplicate create link', async () => {
    const result = (await OperationsList({
      params: Promise.resolve({ entity: 'project_snags' }),
      searchParams: Promise.resolve({ project: snagIds.project }),
    })) as ReactElement<{ createActions: [string, unknown][] }>;
    expect(result.type).toBe(RegisterView);
    expect(
      result.props.createActions.some(([action]) => action === 'snag_create'),
    ).toBe(false);
    expect(m.load).toHaveBeenCalledExactlyOnceWith(
      snagIds.actor,
      snagIds.organization,
      snagIds.project,
    );
  });
  it('keeps unfiltered creation as a project chooser link', async () => {
    const result = (await OperationsList({
      params: Promise.resolve({ entity: 'project_snags' }),
      searchParams: Promise.resolve({}),
    })) as ReactElement<{ createActions: [string, unknown][] }>;
    expect(
      result.props.createActions.some(([action]) => action === 'snag_create'),
    ).toBe(true);
    expect(m.load).not.toHaveBeenCalled();
  });
});
