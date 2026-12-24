import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationForm } from './command-form';
import { OperationHandoverFields } from './operation-handover-fields';
import {
  OperationHandoverWorkspace,
  OperationHandoverTransitions,
} from './operation-handover-workspace';
import {
  OperationHandoverSavedCommands,
  LegacyOperationHandoverRetainedRow,
} from './operation-handover-saved';
import { OperationHandoverProjectChooser } from './operation-handover-project-chooser';
import { WorkReview } from '../phone-sync';
import { operationHandoverFormSchema } from './operation-handover-schema';
import {
  handoverCompleteValues,
  handoverId,
  handoverPlan,
  handoverProject,
  handoverSubmission,
  handoverWorkspace,
} from './operation-handover-ui.test-fixtures';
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
vi.mock('./operation-handover-session', async (original) => ({
  ...(await original<object>()),
  openOperationHandoverSession: mocks.open,
  openOperationHandoverSaved: mocks.list,
}));
vi.mock('./operation-handover-actions', () => ({
  submitOperationHandover: mocks.submit,
  lookupOperationHandover: mocks.lookup,
}));
vi.mock('./operation-request-actions', () => ({
  submitOperationRequest: vi.fn(),
  lookupOperationRequest: vi.fn(),
}));
vi.mock('./operation-plan-actions', () => ({
  submitOperationPlan: vi.fn(),
  lookupOperationPlan: vi.fn(),
}));
vi.mock('./operation-structure-actions', () => ({
  submitOperationStructure: vi.fn(),
  lookupOperationStructure: vi.fn(),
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
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
afterEach(() => {
  expect(mocks.inspectionSubmit).not.toHaveBeenCalled();
  expect(mocks.inspectionLookup).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.phone = true;
});
describe('shared retained handover presentation', () => {
  it('shows independent plan-specific creation links without generic phone preparation', () => {
    const html = renderToStaticMarkup(
      createElement(OperationForm, {
        action: 'handover_create',
        initial: { project_id: handoverProject },
        project: handoverProject,
        phoneCreation: true,
        handoverWorkspace: handoverWorkspace(),
      }),
    );
    expect(html).toContain('Choose an execution plan');
    expect(html).toContain('plan=' + handoverPlan);
    expect(html).toContain('PLAN-B');
    expect(html).toContain('Find saved handover preparations');
    expect(html).not.toContain('Saved on phone. Native Sync');
    expect(mocks.open).not.toHaveBeenCalled();
    expect(
      renderToStaticMarkup(
        createElement(OperationForm, {
          action: 'handover_save',
          initial: { id: handoverId },
          phoneCreation: true,
        }),
      ),
    ).toContain('Open the complete current project handover source');
  });
  it('keeps the project directory navigation-only and rejects malformed project links', () => {
    const html = renderToStaticMarkup(
      createElement(OperationHandoverProjectChooser, {
        projects: [{ id: handoverProject, label: 'Project A' }],
        local: true,
      }),
    );
    expect(html).toContain(
      '/dashboard/operations/command/handover_create?project=' +
        handoverProject,
    );
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Queue');
    expect(
      renderToStaticMarkup(
        createElement(OperationHandoverProjectChooser, {
          projects: [{ id: 'https://foreign.example', label: 'Foreign' }],
          local: true,
        }),
      ),
    ).not.toContain('href=');
  });
  it('shows original frozen labels and required flags without substituting changed template content', () => {
    const p = handoverWorkspace(),
      values = handoverCompleteValues('handover_approve');
    const html = renderToStaticMarkup(
      createElement(OperationHandoverFields, {
        operation: 'handover_approve',
        values,
        source: p.sources[0]!,
        templates: p.templates,
        disabled: false,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('Original keys delivered');
    expect(html).toContain('Required');
    expect(html).toContain('Original warranty documents');
    expect(html).not.toContain('Changed template keys label');
    expect(html).not.toContain('Remove');
    expect(html).toContain('Acknowledgement evidence');
    expect(html).not.toContain('Customer accepted');
  });
  it('retains unfinished date strings and notes and explains effective blank dates', () => {
    const p = handoverWorkspace(),
      raw = operationHandoverFormSchema.parse(
        handoverCompleteValues('handover_save'),
      );
    raw.handover_date = '2026-02-';
    raw.warranty_start = '';
    raw.customer_notes = '  raw customer note  ';
    raw.results[0]!.result = 'unfinished';
    const html = renderToStaticMarkup(
      createElement(OperationHandoverFields, {
        operation: 'handover_save',
        values: raw,
        source: p.sources[0]!,
        disabled: false,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('value="2026-02-"');
    expect(html).toContain('  raw customer note  ');
    expect(html).toContain('Saved choice: unfinished');
    expect(html).toContain('Blank dates keep their saved values');
    expect(html).toContain('Saved date:');
    expect(html).not.toContain('type="date"');
  });
  it('renders only current canonical handover actions and keeps approved records read-only', () => {
    const p = handoverWorkspace();
    p.sources[0]!.actions = ['handover_save'];
    let html = renderToStaticMarkup(
      createElement(OperationHandoverTransitions, {
        handoverWorkspace: p,
        handoverId,
      }),
    );
    expect(html).toContain('/command/handover_save?project=');
    expect(html).not.toContain('/command/handover_approve?project=');
    expect(html).toContain('Original keys delivered');
    p.sources[0]!.status = 'approved';
    p.sources[0]!.actions = [];
    html = renderToStaticMarkup(
      createElement(OperationHandoverTransitions, {
        handoverWorkspace: p,
        handoverId,
      }),
    );
    expect(html).toContain('read-only with its current status');
  });
  it.each(['pending', 'sending', 'done'] as const)(
    'preserves legacy %s handover inputs without generic mutation or invented receipt',
    (state) => {
      const row = {
        key: handoverSubmission,
        kind: 'record' as const,
        state,
        label: 'Legacy handover',
        input: {
          section: 'operation_handover',
          projectId: handoverProject,
          values: {
            action: 'handover_save',
            input: {
              results: [
                {
                  key: 'original',
                  result: 'unfinished',
                  note: '  Original note  ',
                },
              ],
              warranty_start: '2026-02-',
            },
          },
        },
      };
      vi.stubGlobal('window', { businessBundledWorkspace: true });
      const html =
        renderToStaticMarkup(
          createElement(LegacyOperationHandoverRetainedRow, { row }),
        ) + renderToStaticMarkup(createElement(WorkReview, { row }));
      expect(html).toContain('  Original note  ');
      expect(html).toContain('2026-02-');
      expect(html).not.toContain('Submit online');
      expect(html).not.toContain('Discard phone copy');
      expect(html).not.toContain('Original acknowledgement');
    },
  );
  it('requires explicit inspection and submission in both transports', () => {
    renderToStaticMarkup(createElement(OperationHandoverSavedCommands));
    renderToStaticMarkup(
      createElement(OperationHandoverWorkspace, {
        ...handoverWorkspace(),
        action: 'handover_save',
        recordId: handoverId,
      }),
    );
    mocks.phone = false;
    const html = renderToStaticMarkup(
      createElement(OperationHandoverWorkspace, {
        ...handoverWorkspace(),
        action: 'handover_approve',
        recordId: handoverId,
      }),
    );
    expect(html).toContain('Approve handover');
    for (const fn of [mocks.open, mocks.list, mocks.submit, mocks.lookup])
      expect(fn).not.toHaveBeenCalled();
  });
});
