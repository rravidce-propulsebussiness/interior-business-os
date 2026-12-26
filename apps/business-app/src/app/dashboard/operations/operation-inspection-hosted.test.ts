import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CommandPage from './command/[action]/page';
import OperationDetail from './[entity]/[id]/page';
import { OperationCommandView } from './command-view';
import { OperationInspectionProjectChooser } from './operation-inspection-project-chooser';
import {
  inspectionIds,
  inspectionContext,
  inspectionRecord,
} from './operation-inspection.test-fixtures';
const m = vi.hoisted(() => ({
  organization: vi.fn(),
  load: vi.fn(),
  search: vi.fn(),
  options: vi.fn(),
  services: vi.fn(),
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
vi.mock('./operation-inspection-data', () => ({
  loadOperationInspectionContext: m.load,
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

type Props = {
  action: string;
  project: string;
  initial: Record<string, string>;
  inspectionWorkspace: ReturnType<typeof inspectionContext>;
};
const query = (values: unknown) =>
  Promise.resolve(
    values as Awaited<Parameters<typeof CommandPage>[0]['searchParams']>,
  );
beforeEach(() => {
  vi.resetAllMocks();
  m.organization.mockResolvedValue({
    organizationId: inspectionIds.organization,
  });
  m.load.mockImplementation(async () => inspectionContext());
  m.options.mockResolvedValue({
    rows: [{ id: inspectionIds.project, label: 'Authorized project' }],
    has_more: true,
  });
  m.search.mockResolvedValue({ rows: [inspectionRecord()] });
  m.services.mockResolvedValue({
    context: { organizationId: inspectionIds.organization },
    operations: { search: m.search },
    allowed: () => true,
  });
});
describe('hosted formal inspection routes', () => {
  it('keeps the project chooser limited to navigation with the canonical100-character search boundary', async () => {
    const value = 'a'.repeat(100),
      result = (await CommandPage({
        params: Promise.resolve({ action: 'inspection_create' }),
        searchParams: query({ query: value, page: '2' }),
      })) as ReactElement;
    expect(result.type).toBe(OperationInspectionProjectChooser);
    expect(m.options).toHaveBeenCalledExactlyOnceWith(
      'projects',
      undefined,
      value,
      2,
    );
    expect(m.load).not.toHaveBeenCalled();
    await expect(
      CommandPage({
        params: Promise.resolve({ action: 'inspection_create' }),
        searchParams: query({ query: value + 'a' }),
      }),
    ).rejects.toThrow('not found');
  });
  it('keeps a new independent preparation and reinspection hint without treating either as a canonical record', async () => {
    const result = (await CommandPage({
      params: Promise.resolve({ action: 'inspection_create' }),
      searchParams: query({
        project: inspectionIds.project,
        draft: inspectionIds.preparation,
        predecessor: inspectionIds.predecessor,
      }),
    })) as ReactElement<Props>;
    expect(result.type).toBe(OperationCommandView);
    expect(result.props.initial).toEqual({
      project_id: inspectionIds.project,
      draft_id: inspectionIds.preparation,
      predecessor_id: inspectionIds.predecessor,
    });
    expect(result.props.inspectionWorkspace).toEqual(inspectionContext());
    expect(m.search).not.toHaveBeenCalled();
    expect(m.load).toHaveBeenCalledExactlyOnceWith(
      inspectionIds.organization,
      inspectionIds.project,
    );
  });
  it.each(['inspection_save', 'inspection_approve'])(
    'derives the project for %s from the selected physical inspection',
    async (action) => {
      const result = (await CommandPage({
        params: Promise.resolve({ action }),
        searchParams: query({ id: inspectionIds.inspection }),
      })) as ReactElement<Props>;
      expect(result.props.initial).toEqual({
        id: inspectionIds.inspection,
        project_id: inspectionIds.project,
      });
      expect(m.search).toHaveBeenCalledExactlyOnceWith('project_inspections', {
        id: inspectionIds.inspection,
      });
      expect(m.services).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['inspection_create', { project: '' }],
    [
      'inspection_create',
      { project: inspectionIds.project, id: inspectionIds.inspection },
    ],
    [
      'inspection_create',
      { project: inspectionIds.project, plan: inspectionIds.inspection },
    ],
    ['inspection_create', { project: inspectionIds.project, query: '' }],
    ['inspection_create', { draft: inspectionIds.preparation }],
    ['inspection_create', { project: inspectionIds.project, draft: '' }],
    ['inspection_create', { project: inspectionIds.project, predecessor: '' }],
    [
      'inspection_create',
      {
        project: inspectionIds.project,
        predecessor: [inspectionIds.predecessor],
      },
    ],
    ['inspection_create', { project: inspectionIds.project, unknown: 'x' }],
    ['inspection_create', { project: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' }],
    ['inspection_create', { page: '0' }],
    ['inspection_create', { page: '10000' }],
    ['inspection_create', { page: '' }],
    ['inspection_save', {}],
    ['inspection_save', { id: '' }],
    ['inspection_save', { id: [inspectionIds.inspection] }],
    ['inspection_save', { id: inspectionIds.inspection, project: '' }],
    [
      'inspection_save',
      { id: inspectionIds.inspection, draft: inspectionIds.preparation },
    ],
    [
      'inspection_approve',
      { id: inspectionIds.inspection, predecessor: inspectionIds.predecessor },
    ],
    [
      'inspection_approve',
      { id: inspectionIds.inspection, contract: inspectionIds.template },
    ],
  ])(
    'rejects ambiguous or malformed %s selectors %# before reading any physical source',
    async (action, q) => {
      await expect(
        CommandPage({
          params: Promise.resolve({ action: action as string }),
          searchParams: query(q),
        }),
      ).rejects.toThrow('not found');
      expect(m.load).not.toHaveBeenCalled();
      expect(m.search).not.toHaveBeenCalled();
    },
  );
  it('rejects a conflicting project or wrong physical record instead of adopting another inspection', async () => {
    const input = {
      params: Promise.resolve({ action: 'inspection_save' }),
      searchParams: query({
        id: inspectionIds.inspection,
        project: inspectionIds.predecessor,
      }),
    };
    await expect(CommandPage(input)).rejects.toThrow('not found');
    m.search.mockResolvedValue({
      rows: [inspectionRecord({ id: inspectionIds.predecessor })],
    });
    await expect(
      CommandPage({
        ...input,
        searchParams: query({ id: inspectionIds.inspection }),
      }),
    ).rejects.toThrow('not found');
    expect(m.load).not.toHaveBeenCalled();
  });
  it('keeps independent inspection read access available when authoring inventory is incomplete', async () => {
    const context = inspectionContext();
    Object.assign(context, {
      access: { schemaVersion: 1, view: true, complete: false, submit: false },
      creation: null,
      records: [],
      choices: {
        templates: null,
        predecessors: null,
        areas: null,
        packages: null,
        inspectors: null,
      },
      reason: 'Current authoring inventory is unavailable.',
    });
    m.load.mockResolvedValue(context);
    const result = (await CommandPage({
      params: Promise.resolve({ action: 'inspection_save' }),
      searchParams: query({ id: inspectionIds.inspection }),
    })) as ReactElement<Props>;
    expect(result.props.inspectionWorkspace).toEqual(context);
    m.load.mockResolvedValue({
      ...context,
      access: { ...context.access, view: false },
    });
    await expect(
      CommandPage({
        params: Promise.resolve({ action: 'inspection_save' }),
        searchParams: query({ id: inspectionIds.inspection }),
      }),
    ).rejects.toThrow('not found');
  });
  it('loads the dedicated detail workspace while retaining the inspection document links', async () => {
    m.search.mockResolvedValue({
      rows: [
        inspectionRecord({
          status: 'passed',
          approved_at: '2026-12-24T10:00:00Z',
        }),
      ],
    });
    const result = (await OperationDetail({
      params: Promise.resolve({
        entity: 'project_inspections',
        id: inspectionIds.inspection,
      }),
    })) as ReactElement<Props>;
    expect(result.props.inspectionWorkspace).toEqual(inspectionContext());
    expect(m.load).toHaveBeenCalledExactlyOnceWith(
      inspectionIds.organization,
      inspectionIds.project,
    );
  });
});
