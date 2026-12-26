import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommandPage from './command/[action]/page';
import OperationDetail from './[entity]/[id]/page';
import { OperationCommandView } from './command-view';
import { OperationPlanProjectChooser } from './operation-plan-project-chooser';
import type { OperationPlanWorkspaceProps } from './operation-plan-model';
import {
  planContract,
  planIdentity,
  planOrg,
  planProject,
  planRecord,
  planDraftRevision,
  planWorkspace,
} from './operation-plan-ui.test-fixtures';
import { OPERATION_PLAN_ACTIONS } from './operation-plan-types';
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
vi.mock('./operation-plan-data', () => ({ loadOperationPlanContext: m.load }));
vi.mock('./operation-structure-data', () => ({
  loadOperationStructureContext: vi.fn(),
}));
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
afterEach(() => {
  expect(m.inspectionLoad).not.toHaveBeenCalled();
});
beforeEach(() => {
  vi.clearAllMocks();
  m.organization.mockResolvedValue({ organizationId: planOrg });
  const { organizationId, projectId, ...context } = planWorkspace();
  void organizationId;
  void projectId;
  m.load.mockResolvedValue(context);
  m.options.mockResolvedValue({
    rows: [{ id: planProject, label: 'Authorized project' }],
    has_more: true,
  });
  m.search.mockResolvedValue({
    rows: [{ id: planRecord, project_id: planProject, status: 'planning' }],
  });
  m.services.mockResolvedValue({
    context: { organizationId: planOrg },
    operations: { search: m.search },
    allowed: () => true,
  });
});
describe('hosted execution plan source loading', () => {
  it('keeps the unscoped project chooser searchable and paginated without loading a write source', async () => {
    const result = (await CommandPage({
      params: Promise.resolve({ action: 'plan_create' }),
      searchParams: Promise.resolve({ query: 'Living room', page: '2' }),
    })) as ReactElement<{
      projects: { id: string; label: string }[];
      query: string;
      page: number;
      hasMore: boolean;
    }>;
    expect(result.type).toBe(OperationPlanProjectChooser);
    expect(result.props).toMatchObject({
      query: 'Living room',
      page: 2,
      hasMore: true,
    });
    expect(m.options).toHaveBeenCalledWith(
      'projects',
      undefined,
      'Living room',
      2,
    );
    expect(m.load).not.toHaveBeenCalled();
  });
  it.each(OPERATION_PLAN_ACTIONS)(
    'loads the current actor/organization/project source for %s before rendering its shared form',
    async (operation) => {
      const identity = planIdentity(operation),
        selection =
          operation === 'plan_create'
            ? { contract: identity.recordId }
            : { id: identity.recordId };
      const result = (await CommandPage({
        params: Promise.resolve({ action: operation }),
        searchParams: Promise.resolve({ project: planProject, ...selection }),
      })) as ReactElement<{
        action: string;
        project: string;
        initial: Record<string, string>;
        planWorkspace: OperationPlanWorkspaceProps;
      }>;
      expect(result.type).toBe(OperationCommandView);
      expect(m.load).toHaveBeenCalledExactlyOnceWith(planOrg, planProject);
      expect(result.props.planWorkspace.organizationId).toBe(planOrg);
      expect(result.props.planWorkspace.projectId).toBe(planProject);
      expect(result.props.action).toBe(operation);
      expect(
        result.props.initial[
          operation === 'plan_create' ? 'contract_id' : 'id'
        ],
      ).toBe(identity.recordId);
      expect(m.search).not.toHaveBeenCalled();
    },
  );
  it('uses the authorized canonical record to recover a project for existing id-only links', async () => {
    await CommandPage({
      params: Promise.resolve({ action: 'plan_approve' }),
      searchParams: Promise.resolve({ id: planDraftRevision }),
    });
    expect(m.search).toHaveBeenCalledWith('execution_plan_revisions', {
      id: planDraftRevision,
    });
    expect(m.load).toHaveBeenCalledWith(planOrg, planProject);
  });
  it('holds a revoked source and malformed or conflicting route fields before rendering an editor', async () => {
    const input = {
      params: Promise.resolve({ action: 'plan_create' }),
      searchParams: Promise.resolve({
        project: planProject,
        contract: planContract,
      }),
    };
    m.load.mockResolvedValueOnce({
      access: { schemaVersion: 1, complete: false, view: false, submit: false },
      creations: [],
      sources: [],
      managers: [],
      readiness: null,
      reason: 'Revoked',
    });
    await expect(CommandPage(input)).rejects.toThrow('not found');
    m.load.mockClear();
    for (const query of [
      { project: planProject, contract: planContract, id: planRecord },
      { project: 'foreign', contract: planContract },
      { project: planProject, contract: planContract, extra: 'ignored' },
    ])
      await expect(
        CommandPage({ ...input, searchParams: Promise.resolve(query) }),
      ).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
  });
  it.each(['execution_plans', 'execution_plan_revisions'] as const)(
    'passes the actual %s record project context and omits the old generic mutation links',
    async (entity) => {
      const recordId =
        entity === 'execution_plans' ? planRecord : planDraftRevision;
      m.search.mockResolvedValueOnce({
        rows: [{ id: recordId, project_id: planProject, status: 'planning' }],
      });
      const result = (await OperationDetail({
        params: Promise.resolve({ entity, id: recordId }),
      })) as ReactElement<{
        planWorkspace: OperationPlanWorkspaceProps;
        actions: ReactElement;
      }>;
      expect(m.services).toHaveBeenCalledWith('execution.view', true);
      expect(m.load).toHaveBeenCalledWith(planOrg, planProject);
      expect(result.props.planWorkspace.projectId).toBe(planProject);
      const html = renderToStaticMarkup(result.props.actions);
      expect(html).not.toContain('/command/plan_');
      if (entity === 'execution_plans')
        expect(html).toContain(
          '/execution_plan_revisions?project=' + planProject,
        );
    },
  );
});
