import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationForm } from './command-form';
import {
  OperationStructureWorkspace,
  OperationStructureTransitions,
} from './operation-structure-workspace';
import {
  OperationStructureSavedCommands,
  LegacyOperationStructureRetainedRow,
} from './operation-structure-saved';
import { OperationStructureProjectChooser } from './operation-structure-project-chooser';
import { WorkReview } from '../phone-sync';
import { OPERATION_STRUCTURE_ACTIONS } from './operation-structure-types';
import {
  structureIdentity,
  structurePlan,
  structureProject,
  structureSubmission,
  structureWorkspace,
} from './operation-structure-ui.test-fixtures';
import { operationStructureEmptyChoices } from './operation-structure-model';
const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  list: vi.fn(),
  submit: vi.fn(),
  lookup: vi.fn(),
  inspectionSubmit: vi.fn(),
  inspectionLookup: vi.fn(),
  phone: true,
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mocks.phone }));
vi.mock('./operation-structure-session', async (original) => ({
  ...(await original<object>()),
  openOperationStructureSession: mocks.open,
  openOperationStructureSaved: mocks.list,
}));
vi.mock('./operation-structure-actions', () => ({
  submitOperationStructure: mocks.submit,
  lookupOperationStructure: mocks.lookup,
}));
vi.mock('./operation-plan-actions', () => ({
  submitOperationPlan: vi.fn(),
  lookupOperationPlan: vi.fn(),
}));
vi.mock('./operation-handover-actions', () => ({
  submitOperationHandover: vi.fn(),
  lookupOperationHandover: vi.fn(),
}));
vi.mock('./operation-request-actions', () => ({
  submitOperationRequest: vi.fn(),
  lookupOperationRequest: vi.fn(),
}));
const stockBoundary = vi.hoisted(() => ({
  submit: vi.fn(() => {
    throw Error('Unrelated render invoked stock submission');
  }),
  lookup: vi.fn(() => {
    throw Error('Unrelated render invoked stock lookup');
  }),
}));
vi.mock('./operation-stock-actions', () => ({
  submitOperationStock: stockBoundary.submit,
  lookupOperationStock: stockBoundary.lookup,
}));
const snagBoundary = vi.hoisted(() => ({
  submit: vi.fn(() => {
    throw Error('Unrelated render invoked snag submission');
  }),
  lookup: vi.fn(() => {
    throw Error('Unrelated render invoked snag lookup');
  }),
}));
vi.mock('./operation-snag-actions', () => ({
  submitOperationSnag: snagBoundary.submit,
  lookupOperationSnag: snagBoundary.lookup,
}));
vi.mock('./operation-work-order-actions', () => ({
  submitOperationWorkOrder: () => {
    throw Error('Unrelated render invoked work-order submission');
  },
  lookupOperationWorkOrder: () => {
    throw Error('Unrelated render invoked work-order lookup');
  },
}));
vi.mock('./operation-admin-actions', () => ({
  loadOperationAdmin: () => {
    throw Error('Unrelated render invoked administration load');
  },
  submitOperationAdmin: () => {
    throw Error('Unrelated render invoked administration submission');
  },
  lookupOperationAdmin: () => {
    throw Error('Unrelated render invoked administration lookup');
  },
}));
vi.mock('./operation-inspection-actions', () => ({
  submitOperationInspection: mocks.inspectionSubmit,
  lookupOperationInspection: mocks.inspectionLookup,
}));
vi.mock('./actions', () => ({
  operationCommand: vi.fn(),
  operationChoices: vi.fn(),
  saveSiteNote: vi.fn(),
  saveTaskProgress: vi.fn(),
  saveMilestoneProgress: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
afterEach(() => {
  expect(mocks.inspectionSubmit).not.toHaveBeenCalled();
  expect(mocks.inspectionLookup).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.phone = true;
});
describe('shared structure command routing and inspection', () => {
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'routes %s to its exact dedicated original instead of generic queue controls',
    (action) => {
      const identity = structureIdentity(action),
        html = renderToStaticMarkup(
          createElement(OperationForm, {
            action,
            project: identity.projectId,
            initial: { id: identity.recordId, plan_id: identity.planId },
            structureWorkspace: structureWorkspace(action),
          }),
        );
      expect(html).toContain(
        'data-structure-record="' + identity.recordId + '"',
      );
      expect(html).not.toContain('Submit online');
      expect(html).not.toContain('Queue command');
      expect(
        renderToStaticMarkup(createElement(OperationForm, { action })),
      ).toContain('Open the complete current structure source');
      expect(mocks.open).not.toHaveBeenCalled();
    },
  );
  it('preserves project and plan selection plus independently addressed creation preparations', () => {
    const workspace = structureWorkspace(),
      first = structureIdentity('save_project_tasks', 'creation'),
      html = renderToStaticMarkup(
        createElement(OperationStructureWorkspace, {
          ...workspace,
          action: first.operation,
        }),
      );
    expect(html).toContain('Choose a plan');
    expect(html).toContain('&amp;plan=' + structurePlan);
    expect(html).not.toContain('draft=');
    const selected = renderToStaticMarkup(
      createElement(OperationStructureWorkspace, {
        ...workspace,
        action: first.operation,
        planId: first.planId,
      }),
    );
    expect(selected).toContain('Start independent record preparation');
    const draft = renderToStaticMarkup(
      createElement(OperationStructureWorkspace, {
        ...workspace,
        action: first.operation,
        planId: first.planId,
        identity: first,
      }),
    );
    expect(draft).toContain('data-structure-record="' + first.recordId + '"');
    expect(draft).toContain('Prepare another independent record');
  });
  it('keeps the entity-specific project chooser navigation-only and rejects forged action/entity pairs', () => {
    const props = {
      action: 'save_project_tasks' as const,
      entity: 'project_tasks' as const,
      projects: [{ id: structureProject, label: 'Authorized site' }],
      local: true,
    };
    const html = renderToStaticMarkup(
      createElement(OperationStructureProjectChooser, props),
    );
    expect(html).toContain(
      '/command/save_project_tasks?project=' + structureProject,
    );
    expect(html).not.toContain('<form');
    expect(
      renderToStaticMarkup(
        createElement(OperationStructureProjectChooser, {
          ...props,
          entity: 'work_packages',
        }),
      ),
    ).not.toContain('href=');
    expect(
      renderToStaticMarkup(
        createElement(OperationStructureProjectChooser, {
          ...props,
          projects: [{ id: 'foreign', label: 'Bad' }],
        }),
      ),
    ).not.toContain('href=');
  });
  it('exposes only currently allowed task/dependency actions and retains narrow original readers without broad authoring labels', () => {
    const identity = structureIdentity(),
      workspace = structureWorkspace(),
      props = {
        structureWorkspace: workspace,
        entity: workspace.entity,
        projectId: identity.projectId,
        planId: identity.planId,
        recordId: identity.recordId,
      };
    const html = renderToStaticMarkup(
      createElement(OperationStructureTransitions, props),
    );
    expect(html).toContain('/command/dependency_add?project=');
    expect(html).toContain('Original cabinet installation');
    const narrow = {
      ...workspace,
      access: { ...workspace.access, executionView: false, submit: false },
      sources: [],
      creations: [],
      choices: operationStructureEmptyChoices(),
    };
    const read = renderToStaticMarkup(
      createElement(OperationStructureTransitions, {
        ...props,
        structureWorkspace: narrow,
      }),
    );
    expect(read).toContain('Open saved structure command');
    expect(read).not.toContain('/command/dependency_add?project=');
    expect(read).not.toContain('Current eligible member');
    expect(read).not.toContain('Original cabinet installation');
  });
  it.each(['draft', 'pending', 'sending', 'review', 'done'] as const)(
    'keeps legacy %s exact input readable without impossible replay or discard controls',
    (state) => {
      const row = {
        key: structureSubmission,
        kind: 'record' as const,
        state,
        label: 'Legacy structure',
        input: {
          section: 'operations',
          values: {
            action: 'save_project_tasks',
            input: {
              project_id: structureProject,
              title: '  Original legacy title  ',
              planned_start: '2026-02-',
              weight: '0001.0000007',
            },
          },
        },
      };
      vi.stubGlobal('window', { businessBundledWorkspace: true });
      const html =
        renderToStaticMarkup(
          createElement(LegacyOperationStructureRetainedRow, { row }),
        ) + renderToStaticMarkup(createElement(WorkReview, { row }));
      expect(html).toContain('2026-02-');
      expect(html).toContain('0001.0000007');
      expect(html).not.toContain('Submit online');
      expect(html).not.toContain('Discard phone copy');
      expect(html).not.toContain('Original acknowledgement');
    },
  );
  it('does not read, submit or perform receipt lookup automatically in hosted or phone renders', () => {
    renderToStaticMarkup(createElement(OperationStructureSavedCommands));
    mocks.phone = false;
    const identity = structureIdentity('dependency_add');
    const html = renderToStaticMarkup(
      createElement(OperationStructureWorkspace, {
        ...structureWorkspace(),
        action: identity.operation,
        identity,
      }),
    );
    expect(html).toContain('predecessor');
    expect(html).not.toContain('Queue');
    for (const method of [mocks.open, mocks.list, mocks.submit, mocks.lookup])
      expect(method).not.toHaveBeenCalled();
  });
});
