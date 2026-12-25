import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperationForm } from './command-form';
import {
  OperationPlanFields,
  OperationPlanSourceSummary,
} from './operation-plan-fields';
import {
  OperationPlanWorkspace,
  OperationPlanTransitions,
} from './operation-plan-workspace';
import {
  OperationPlanSavedCommands,
  LegacyOperationPlanRetainedRow,
} from './operation-plan-saved';
import { OperationPlanProjectChooser } from './operation-plan-project-chooser';
import { WorkReview } from '../phone-sync';
import {
  operationPlanCreateFormSchema,
  operationPlanStatusFormSchema,
} from './operation-plan-schema';
import { OPERATION_PLAN_ACTIONS } from './operation-plan-types';
import {
  planCompleteValues,
  planContract,
  planDraftRevision,
  planApprovedRevision,
  planIdentity,
  planProject,
  planRecord,
  planSubmission,
  planWorkspace,
} from './operation-plan-ui.test-fixtures';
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
vi.mock('./operation-plan-session', async (original) => ({
  ...(await original<object>()),
  openOperationPlanSession: mocks.open,
  openOperationPlanSaved: mocks.list,
}));
vi.mock('./operation-plan-actions', () => ({
  submitOperationPlan: mocks.submit,
  lookupOperationPlan: mocks.lookup,
}));
vi.mock('./operation-structure-actions', () => ({
  submitOperationStructure: vi.fn(),
  lookupOperationStructure: vi.fn(),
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
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
afterEach(() => {
  expect(mocks.inspectionSubmit).not.toHaveBeenCalled();
  expect(mocks.inspectionLookup).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.phone = true;
});

describe('shared retained execution plan presentation', () => {
  it('provides independent contract preparation links and existing plan navigation', () => {
    const html = renderToStaticMarkup(
      createElement(OperationForm, {
        action: 'plan_create',
        project: planProject,
        initial: { project_id: planProject },
        phoneCreation: true,
        planWorkspace: planWorkspace(),
      }),
    );
    expect(html).toContain('Choose an accepted contract');
    expect(html).toContain('contract=' + planContract);
    expect(html).toContain('CONTRACT-B');
    expect(html).toContain('/execution_plans/' + planRecord);
    expect(html).toContain('Find saved execution plan preparations');
    expect(html).not.toContain('Saved on phone. Native Sync');
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it.each(OPERATION_PLAN_ACTIONS)(
    'routes %s into the retained source without generic fallback',
    (operation) => {
      const identity = planIdentity(operation),
        html = renderToStaticMarkup(
          createElement(OperationForm, {
            action: operation,
            project: planProject,
            initial:
              operation === 'plan_create'
                ? { contract_id: identity.recordId }
                : { id: identity.recordId },
            planWorkspace: planWorkspace(),
          }),
        );
      expect(html).toContain('data-plan-record="' + identity.recordId + '"');
      expect(html).not.toContain('Submit online');
      expect(html).not.toContain('Queue command');
      expect(mocks.open).not.toHaveBeenCalled();
      expect(
        renderToStaticMarkup(
          createElement(OperationForm, { action: operation }),
        ),
      ).toContain('Open the complete current execution plan source');
    },
  );
  it('keeps the project chooser navigation-only and rejects malformed project identifiers', () => {
    const html = renderToStaticMarkup(
      createElement(OperationPlanProjectChooser, {
        projects: [{ id: planProject, label: 'Project A' }],
        local: true,
      }),
    );
    expect(html).toContain(
      '/dashboard/operations/command/plan_create?project=' + planProject,
    );
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Queue');
    expect(
      renderToStaticMarkup(
        createElement(OperationPlanProjectChooser, {
          projects: [{ id: 'https://foreign.example', label: 'Invalid' }],
          local: true,
        }),
      ),
    ).not.toContain('href=');
  });
  it('retains invalid unfinished dates and manager choices without coercing optional fields', () => {
    const p = planWorkspace(),
      raw = operationPlanCreateFormSchema.parse(
        planCompleteValues('plan_create'),
      );
    raw.manager_id = ' unfinished manager ';
    raw.planned_start = '2026-02-';
    raw.planned_end = '';
    raw.notes = '  Original raw notes  ';
    const html = renderToStaticMarkup(
      createElement(OperationPlanFields, {
        operation: 'plan_create',
        values: raw,
        source: p.creations[0]!,
        managers: p.managers,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('value="2026-02-"');
    expect(html).toContain('Saved manager choice:  unfinished manager ');
    expect(html).toContain('  Original raw notes  ');
    expect(html).toContain('Empty dates leave the new plan dates unset');
    expect(html).not.toContain('type="date"');
  });
  it('shows the complete human-readable review, dependency names, and separately frozen approved snapshot', () => {
    const p = planWorkspace(),
      source = p.sources.find(
        (s) => s.target.revisionId === planApprovedRevision,
      )!;
    const html = renderToStaticMarkup(
      createElement(OperationPlanSourceSummary, { source, original: true }),
    );
    expect(html).toContain('Original approved estimate');
    expect(html).toContain('EST-ONE');
    expect(html).toContain('Saved approved revision snapshot');
    expect(html).toContain('Frozen approved installation task');
    expect(html).toContain(
      '<strong>Description:</strong>   Complete original task description',
    );
    expect(html).toContain('<dt>Planned start</dt>');
    expect(html).toContain('0% complete');
    expect(html).toContain(
      '<strong>Task notes:</strong>   Original task notes',
    );
    expect(html).toContain(
      'Original dependent task follows Original installation task.',
    );
    expect(html).toContain('Work package: Original living room work');
    expect(html).toContain('Milestone: Original fit-out milestone');
    expect(html).toContain('Tasks complete: Yes');
    expect(html).toContain(
      '<summary>Exact original complete plan review evidence</summary>',
    );
    expect(html).toContain('Exact original source evidence');
    expect(html).not.toContain('<details open');
  });
  it('renders only allowed plan/revision actions while keeping approved revision history inspectable', () => {
    const p = planWorkspace();
    const plan = renderToStaticMarkup(
      createElement(OperationPlanTransitions, {
        planWorkspace: p,
        entity: 'execution_plans',
        recordId: planRecord,
      }),
    );
    expect(plan).toContain('/command/plan_status?project=');
    expect(plan).not.toContain('/command/plan_revise?project=');
    expect(plan).toContain('/execution_plan_revisions/' + planApprovedRevision);
    const draft = renderToStaticMarkup(
      createElement(OperationPlanTransitions, {
        planWorkspace: p,
        entity: 'execution_plan_revisions',
        recordId: planDraftRevision,
      }),
    );
    expect(draft).toContain('/command/plan_refresh?project=');
    expect(draft).toContain('/command/plan_approve?project=');
    const approved = renderToStaticMarkup(
      createElement(OperationPlanTransitions, {
        planWorkspace: p,
        entity: 'execution_plan_revisions',
        recordId: planApprovedRevision,
      }),
    );
    expect(approved).toContain('read-only with its current status');
    expect(approved).toContain('Frozen approved installation task');
    expect(approved).not.toContain('/command/plan_approve?project=');
  });
  it('retains invalid physical status and reason, with current eligible choices and no inferred acceptance', () => {
    const p = planWorkspace(),
      raw = operationPlanStatusFormSchema.parse(
        planCompleteValues('plan_status'),
      );
    raw.status = 'unfinished';
    raw.reason = '  Original unfinished reason  ';
    const html = renderToStaticMarkup(
      createElement(OperationPlanFields, {
        operation: 'plan_status',
        values: raw,
        source: p.sources[0]!,
        managers: [],
        change: vi.fn(),
      }),
    );
    expect(html).toContain('Saved status: unfinished');
    expect(html).toContain('  Original unfinished reason  ');
    expect(html).toContain('value="in_progress"');
    expect(html).not.toContain('Customer accepted');
  });
  it.each(['draft', 'pending', 'sending', 'review', 'done'] as const)(
    'keeps legacy %s raw records read-only without inventing a stored project or typed receipt',
    (state) => {
      const row = {
        key: planSubmission,
        kind: 'record' as const,
        state,
        label: 'Earlier execution plan',
        input: {
          section: 'operations',
          values: {
            action: 'plan_create',
            input: {
              contract_id: planContract,
              planned_start: '2026-02-',
              notes: '  Original legacy notes  ',
            },
          },
        },
      };
      vi.stubGlobal('window', { businessBundledWorkspace: true });
      const html =
        renderToStaticMarkup(
          createElement(LegacyOperationPlanRetainedRow, { row }),
        ) + renderToStaticMarkup(createElement(WorkReview, { row }));
      expect(html).toContain('2026-02-');
      expect(html).toContain('  Original legacy notes  ');
      expect(html).not.toContain('projectId');
      expect(html).not.toContain('Submit online');
      expect(html).not.toContain('Discard phone copy');
      expect(html).not.toContain('Original acknowledgement');
    },
  );
  it('requires explicit inspection, submission and receipt lookup in phone and hosted presentations', () => {
    renderToStaticMarkup(createElement(OperationPlanSavedCommands));
    renderToStaticMarkup(
      createElement(OperationPlanWorkspace, {
        ...planWorkspace(),
        action: 'plan_status',
        recordId: planRecord,
      }),
    );
    mocks.phone = false;
    expect(
      renderToStaticMarkup(
        createElement(OperationPlanWorkspace, {
          ...planWorkspace(),
          action: 'plan_approve',
          recordId: planDraftRevision,
        }),
      ),
    ).toContain('Approve plan revision');
    for (const fn of [mocks.open, mocks.list, mocks.submit, mocks.lookup])
      expect(fn).not.toHaveBeenCalled();
  });
});
