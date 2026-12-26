import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommandPage from './command/[action]/page';
import OperationDetail from './[entity]/[id]/page';
import { OperationCommandView } from './command-view';
import { OperationStructureProjectChooser } from './operation-structure-project-chooser';
import { operationStructureEntity } from './operation-structure-model';
import { OPERATION_STRUCTURE_ACTIONS } from './operation-structure-types';
import {
  structureId,
  structureIdentity,
  structureOrg,
  structurePlan,
  structureProject,
  structureWorkspace,
} from './operation-structure-ui.test-fixtures';

const m = vi.hoisted(() => ({
  organization: vi.fn(),
  load: vi.fn(),
  search: vi.fn(),
  options: vi.fn(),
  services: vi.fn(),
  inspectionLoad: vi.fn(),
}));
const stockBoundary = vi.hoisted(() => ({
  load: vi.fn(() => {
    throw Error('Unrelated route invoked stock source');
  }),
}));
vi.mock('./mobile-operation-stock-workspace', () => ({
  loadOperationStockWorkspace: stockBoundary.load,
}));
const snagBoundary = vi.hoisted(() => ({
  load: vi.fn(() => {
    throw Error('Unrelated route invoked snag source');
  }),
}));
vi.mock('./mobile-operation-snag-workspace', () => ({
  loadOperationSnagWorkspace: snagBoundary.load,
}));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: m.organization,
  pageServices: async () => ({ client: {} }),
}));
vi.mock('@business-os/database/operations', () => ({
  createOperationsRepository: () => ({ search: m.search, options: m.options }),
}));
vi.mock('./service', () => ({ operationsServices: m.services }));
vi.mock('./operation-structure-data', () => ({
  loadOperationStructureContext: m.load,
}));
vi.mock('./operation-plan-data', () => ({ loadOperationPlanContext: vi.fn() }));
vi.mock('./operation-handover-data', () => ({
  loadOperationHandoverContext: vi.fn(),
}));
vi.mock('./operation-inspection-data', () => ({
  loadOperationInspectionContext: m.inspectionLoad,
}));
vi.mock('./operation-request-data', () => ({
  loadOperationRequestContext: vi.fn(),
}));
vi.mock('./operation-work-order-data', () => ({
  loadOperationWorkOrderContext: vi.fn(),
}));
vi.mock('./operation-admin-actions', () => ({
  loadOperationAdmin: vi.fn(),
}));
vi.mock('./milestone-command-data', () => ({ loadMilestoneCommand: vi.fn() }));
vi.mock('./site-note-command-data', () => ({ loadSiteNoteCommand: vi.fn() }));
vi.mock('./task-progress-command-data', () => ({
  loadTaskProgressCommand: vi.fn(),
}));
vi.mock('./command-view', () => ({ OperationCommandView: () => null }));
vi.mock('./register-view', () => ({ RecordView: () => null }));
vi.mock('./site-form', () => ({ SiteForm: () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw Error('not found');
  },
}));

const creations = [
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
] as const;
type CommandProps = {
  action: string;
  project: string;
  initial: Record<string, string>;
  structureWorkspace: ReturnType<typeof structureWorkspace>;
};
afterEach(() => {
  expect(m.inspectionLoad).not.toHaveBeenCalled();
});
beforeEach(() => {
  vi.clearAllMocks();
  m.organization.mockResolvedValue({ organizationId: structureOrg });
  m.load.mockImplementation(async (_org, _project, entity) => {
    const { organizationId, projectId, ...context } = structureWorkspace(
      ('save_' + entity) as (typeof creations)[number],
    );
    void organizationId;
    void projectId;
    return context;
  });
  m.options.mockResolvedValue({
    rows: [{ id: structureProject, label: 'Authorized project' }],
    has_more: true,
  });
  m.search.mockImplementation(async (_entity, { id }) => ({
    rows: [
      {
        id,
        project_id: structureProject,
        plan_id: structurePlan,
        status: 'planning',
      },
    ],
  }));
  m.services.mockResolvedValue({
    context: { organizationId: structureOrg },
    operations: { search: m.search },
    allowed: () => true,
  });
});

describe('hosted plan structure routes', () => {
  it.each([...creations, 'plan_create', 'handover_create', 'request_create'])(
    'enforces the canonical project-search boundary for %s before calling the RPC',
    async (action) => {
      const query = 'a'.repeat(100);
      await CommandPage({
        params: Promise.resolve({ action }),
        searchParams: Promise.resolve({ query }),
      });
      expect(m.options).toHaveBeenCalledExactlyOnceWith(
        'projects',
        undefined,
        query,
        1,
      );
      m.options.mockClear();
      await expect(
        CommandPage({
          params: Promise.resolve({ action }),
          searchParams: Promise.resolve({ query: `${query}a` }),
        }),
      ).rejects.toThrow('not found');
      expect(m.options).not.toHaveBeenCalled();
      expect(m.search).not.toHaveBeenCalled();
      expect(m.load).not.toHaveBeenCalled();
    },
  );

  it.each(creations)(
    'keeps the %s project chooser separate from authoring authority',
    async (action) => {
      const result = (await CommandPage({
        params: Promise.resolve({ action }),
        searchParams: Promise.resolve({ query: 'North', page: '2' }),
      })) as ReactElement;
      expect(result.type).toBe(OperationStructureProjectChooser);
      expect(result.props).toMatchObject({
        action,
        entity: operationStructureEntity(action),
        query: 'North',
        page: 2,
        hasMore: true,
      });
      expect(m.options).toHaveBeenCalledExactlyOnceWith(
        'projects',
        undefined,
        'North',
        2,
      );
      expect(m.load).not.toHaveBeenCalled();
      expect(m.search).not.toHaveBeenCalled();
    },
  );

  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'derives %s project and plan only from the selected canonical record',
    async (action) => {
      const identity = structureIdentity(action);
      const result = (await CommandPage({
        params: Promise.resolve({ action }),
        searchParams: Promise.resolve({ id: identity.recordId }),
      })) as ReactElement<CommandProps>;
      expect(result.type).toBe(OperationCommandView);
      expect(m.search).toHaveBeenCalledExactlyOnceWith(
        operationStructureEntity(action),
        { id: identity.recordId },
      );
      expect(m.load).toHaveBeenCalledExactlyOnceWith(
        structureOrg,
        structureProject,
        operationStructureEntity(action),
      );
      expect(result.props.initial).toEqual({
        project_id: structureProject,
        plan_id: structurePlan,
        id: identity.recordId,
      });
      expect(result.props.structureWorkspace).toMatchObject({
        organizationId: structureOrg,
        projectId: structureProject,
        entity: operationStructureEntity(action),
      });
    },
  );

  it.each(creations)(
    'preserves independent %s creation identities without an existing-record query',
    async (action) => {
      const draft = structureId(700);
      const result = (await CommandPage({
        params: Promise.resolve({ action }),
        searchParams: Promise.resolve({
          project: structureProject,
          plan: structurePlan,
          draft,
        }),
      })) as ReactElement<CommandProps>;
      expect(result.props.initial).toEqual({
        project_id: structureProject,
        plan_id: structurePlan,
        draft_id: draft,
      });
      expect(m.search).not.toHaveBeenCalled();
      expect(m.load).toHaveBeenCalledExactlyOnceWith(
        structureOrg,
        structureProject,
        operationStructureEntity(action),
      );
    },
  );

  it('rejects empty, duplicated, conflicting and noncanonical selectors before loading an authoring source', async () => {
    const params = Promise.resolve({ action: 'save_project_tasks' });
    const id = structureIdentity().recordId;
    const queries: Record<string, unknown>[] = [
      { project: '' },
      { plan: '' },
      { id: '' },
      { draft: '' },
      { page: '' },
      { project: structureProject, extra: 'ignored' },
      { project: [structureProject, structureProject] },
      {
        project: structureProject,
        plan: structurePlan,
        id,
        draft: structureId(700),
      },
      { project: structureProject, draft: structureId(700) },
      { plan: structurePlan, draft: structureId(700) },
      { project: structureProject, plan: structurePlan, query: 'ignored' },
      { project: structureProject, plan: structurePlan, page: '1' },
      { project: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
      { project: structureProject, id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
    ];
    for (const query of queries) {
      await expect(
        CommandPage({
          params,
          searchParams: Promise.resolve(query) as Parameters<
            typeof CommandPage
          >[0]['searchParams'],
        }),
      ).rejects.toThrow('not found');
    }
    expect(m.search).not.toHaveBeenCalled();
    expect(m.options).not.toHaveBeenCalled();
    expect(m.load).not.toHaveBeenCalled();
  });

  it.each(['dependency_add', 'dependency_remove'])(
    'requires a selected existing task for %s',
    async (action) => {
      for (const query of [
        {},
        { project: structureProject },
        {
          project: structureProject,
          plan: structurePlan,
          draft: structureId(700),
        },
      ])
        await expect(
          CommandPage({
            params: Promise.resolve({ action }),
            searchParams: Promise.resolve(query),
          }),
        ).rejects.toThrow('not found');
      expect(m.search).not.toHaveBeenCalled();
      expect(m.load).not.toHaveBeenCalled();
    },
  );

  it('holds mismatched or missing canonical records and revoked current entity access', async () => {
    const identity = structureIdentity();
    const input = {
      params: Promise.resolve({ action: identity.operation }),
      searchParams: Promise.resolve({
        id: identity.recordId,
        project: structureProject,
        plan: structurePlan,
      }),
    };
    for (const row of [
      null,
      {
        id: structureId(800),
        project_id: structureProject,
        plan_id: structurePlan,
      },
      {
        id: identity.recordId,
        project_id: structureId(800),
        plan_id: structurePlan,
      },
      {
        id: identity.recordId,
        project_id: structureProject,
        plan_id: structureId(800),
      },
    ]) {
      m.search.mockResolvedValueOnce({ rows: row ? [row] : [] });
      await expect(CommandPage(input)).rejects.toThrow('not found');
    }
    expect(m.load).not.toHaveBeenCalled();
    m.load.mockResolvedValueOnce({ access: { view: false } });
    await expect(CommandPage(input)).rejects.toThrow('not found');
    m.organization.mockResolvedValueOnce(null);
    m.load.mockClear();
    await expect(CommandPage(input)).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
  });

  it.each(creations)(
    'loads %s detail authority by exact project and entity',
    async (action) => {
      const identity = structureIdentity(action),
        entity = operationStructureEntity(action);
      const result = (await OperationDetail({
        params: Promise.resolve({ entity, id: identity.recordId }),
      })) as ReactElement<{
        structureWorkspace: CommandProps['structureWorkspace'];
      }>;
      expect(m.load).toHaveBeenCalledExactlyOnceWith(
        structureOrg,
        structureProject,
        entity,
      );
      expect(result.props.structureWorkspace).toMatchObject({
        organizationId: structureOrg,
        projectId: structureProject,
        entity,
      });
    },
  );
});
