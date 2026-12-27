import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OperationStructureFields,
  OperationStructureSourceSummary,
} from './operation-structure-fields';
import { newOperationStructureForm } from './operation-structure-form';
import {
  structureChoices,
  structureContract,
  structureId,
  structureMember,
  structureMilestoneSource,
  structurePlan,
  structurePredecessor,
  structureProject,
  structureQuotation,
  structureScope,
  structureTask,
  structureTaskSource,
  structureWorkSource,
} from './operation-structure-ui.test-fixtures';

afterEach(() => vi.unstubAllGlobals());

describe('structure fields and original review', () => {
  it('keeps incomplete dates, exact large weights, unknown choices and whitespace visible without native HTML normalization', () => {
    const source = structureTaskSource();
    const values = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    values.planned_start = '2026-02-';
    values.planned_end = '';
    values.assigned_to = ' unfinished person ';
    values.priority = ' unfinished priority ';
    values.notes = '  exact unfinished notes\nNext line  ';
    const change = vi.fn();
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_tasks',
        values,
        source,
        choices: structureChoices(),
        change,
      }),
    );
    expect(html).toContain('value="2026-02-"');
    expect(html).toContain('value="9007199254740993.000001"');
    expect(html).toContain('Saved choice:  unfinished person ');
    expect(html).toContain('Saved choice:  unfinished priority ');
    expect(html).toContain('  exact unfinished notes\nNext line  ');
    expect(html).toContain('Planned end after this save: 2026-12-31');
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('type="number"');
    expect(html).not.toContain('aria-label="Task status"');
    expect(html).not.toContain('aria-label="Progress %"');
    expect(change).not.toHaveBeenCalled();
  });
  it('preserves sequence spelling and explains blank text, dates and references against the saved record', () => {
    const source = structureMilestoneSource();
    const values = newOperationStructureForm(
      'save_project_milestones',
      structureProject,
      structurePlan,
      source,
    );
    values.sequence = ' 1e3 ';
    values.planned_start = '';
    values.description = '';
    values.owner_id = '';
    values.notes = '';
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_milestones',
        values,
        source,
        choices: structureChoices(),
        change: vi.fn(),
      }),
    );
    expect(html).toContain('value=" 1e3 "');
    expect(html).toContain('Keep saved value');
    expect(html).toContain('Blank keeps the saved value: 0');
    expect(html).toContain(
      'Blank keeps the saved value:   Complete original milestone description  ',
    );
    expect(html).toContain('Blank keeps the saved value: ' + structureMember);
    expect(html).toContain('Planned start after this save: 2026-12-24');
    expect(html).toContain(
      'Existing dates and references cannot be cleared here',
    );
    expect(html).not.toContain('Clear owner');
    expect(html).not.toContain('Clear date');
  });
  it('distinguishes an unavailable directory from an authorized empty directory without removing the saved choice', () => {
    const source = structureTaskSource();
    const values = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    const choices = structureChoices();
    choices.members = null;
    let html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_tasks',
        values,
        source,
        choices,
        change: vi.fn(),
      }),
    );
    expect(html).toMatch(
      /<select[^>]*aria-label="Assigned to"[^>]*disabled=""/,
    );
    expect(html).toContain('Choices are unavailable for this source.');
    expect(html).toContain('Saved choice: ' + structureMember);
    choices.members = [];
    html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_tasks',
        values,
        source,
        choices,
        change: vi.fn(),
      }),
    );
    expect(html).not.toMatch(
      /<select[^>]*aria-label="Assigned to"[^>]*disabled=""/,
    );
    expect(html).toContain('No current choices are available.');
    expect(html).toContain('Saved choice: ' + structureMember);
  });
  it('shows the scope-derived source without replacing raw source fields or revealing scopes from another contract', () => {
    const source = structureWorkSource();
    const values = newOperationStructureForm(
      'save_work_packages',
      structureProject,
      structurePlan,
      source,
    );
    values.scope_id = structureScope;
    values.source_type = 'manual';
    values.source_id = ' unfinished original source ';
    const before = structuredClone(values);
    const choices = structureChoices();
    choices.scopes = [
      ...choices.scopes!,
      {
        ...choices.scopes![0]!,
        id: structureId(80),
        contractId: structureId(81),
        label: 'Foreign contract scope',
      },
    ];
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_work_packages',
        values,
        source,
        choices,
        contractId: structureContract,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('Approved cabinetry estimate scope');
    expect(html).toContain(
      'Source reference used for this scope: ' + structureQuotation,
    );
    expect(html).toContain('value=" unfinished original source "');
    expect(html).toContain('value="manual" selected=""');
    expect(html).toContain(
      'The entered source fields remain unchanged in this preparation.',
    );
    expect(html).not.toContain('Foreign contract scope');
    expect(values).toEqual(before);
  });
  it('shows an unchanged blank scope as kept and holds its commercial explanation when the current scope is unavailable', () => {
    const source = structureWorkSource();
    source.record!.scope_id = structureScope;
    source.record!.source_type = 'quotation';
    source.record!.source_id = structureQuotation;
    const values = newOperationStructureForm(
      'save_work_packages',
      structureProject,
      structurePlan,
      source,
    );
    values.scope_id = '';
    const choices = structureChoices();
    choices.scopes = null;
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_work_packages',
        values,
        source,
        choices,
        contractId: structureContract,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('The blank estimate scope keeps the saved scope.');
    expect(html).toContain('This scope needs a current source review');
    expect(html).not.toContain('Approved cabinetry estimate scope');
    expect(values.scope_id).toBe('');
  });
  it('shows narrow eligibility for a kept reference without disclosing or substituting an unavailable directory', () => {
    const source = structureWorkSource();
    source.record!.scope_id = structureScope;
    source.record!.source_type = 'quotation';
    source.record!.source_id = structureQuotation;
    const values = newOperationStructureForm(
      'save_work_packages',
      structureProject,
      structurePlan,
      source,
    );
    values.scope_id = '';
    values.source_type = 'manual';
    const choices = structureChoices();
    choices.scopes = null;
    choices.commercialSources = null;
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_work_packages',
        values,
        source,
        choices,
        contractId: structureContract,
        keptReferences: [
          {
            field: 'scope_id',
            id: structureScope,
            eligible: true,
            sourceType: 'quotation',
            sourceId: structureQuotation,
          },
        ],
        change: vi.fn(),
      }),
    );
    expect(html).toContain('The saved reference remains eligible.');
    expect(html).toContain(
      'The saved scope and its recorded commercial source remain eligible.',
    );
    expect(html).toContain(
      'Recorded source: quotation · ' + structureQuotation,
    );
    expect(html).not.toContain('Approved cabinetry estimate scope');
    expect(html).not.toContain('Quotation Q-ONE');
    expect(html).not.toContain('This scope needs a current source review');
    expect(values.source_type).toBe('manual');
    expect(values.scope_id).toBe('');
  });
  it('does not present an ineligible kept person as a valid blank replacement', () => {
    const source = structureTaskSource();
    const values = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    values.assigned_to = '';
    const choices = structureChoices();
    choices.members = null;
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_tasks',
        values,
        source,
        choices,
        keptReferences: [
          { field: 'assigned_to', id: structureMember, eligible: false },
        ],
        change: vi.fn(),
      }),
    );
    expect(html).toContain(
      'The saved reference needs an eligible current replacement before submission.',
    );
    expect(html).not.toContain('The saved reference remains eligible.');
    expect(values.assigned_to).toBe('');
  });
  it('uses the current commercial inventory for a work package without a scope and preserves a held manual reference', () => {
    const source = structureWorkSource();
    const values = newOperationStructureForm(
      'save_work_packages',
      structureProject,
      structurePlan,
      source,
    );
    values.source_type = 'quotation';
    values.source_id = structureQuotation;
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_work_packages',
        values,
        source,
        choices: structureChoices(),
        contractId: structureContract,
        change: vi.fn(),
      }),
    );
    expect(html).toContain('Reviewed commercial source: Quotation Q-ONE');
    source.record!.source_type = 'quotation';
    source.record!.source_id = structureQuotation;
    values.source_type = 'manual';
    values.source_id = '';
    const held = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_work_packages',
        values,
        source,
        choices: structureChoices(),
        contractId: structureContract,
        change: vi.fn(),
      }),
    );
    expect(held).toContain(
      'A blank reference keeps an existing reference, so it cannot clear one.',
    );
  });
  it.each(['dependency_add', 'dependency_remove'] as const)(
    'reviews %s using predecessor names without changing task progress or hiding completed predecessors',
    (operation) => {
      const source = structureTaskSource();
      const values = { predecessor_id: structurePredecessor };
      const html = renderToStaticMarkup(
        createElement(OperationStructureFields, {
          operation,
          values,
          source,
          choices: structureChoices(),
          change: vi.fn(),
        }),
      );
      expect(html).toContain(
        'Original cabinet installation follows Complete the electrical work.',
      );
      expect(html).toContain('Task progress and completion remain unchanged');
      expect(html).toContain(
        'The selected relationship is currently recorded.',
      );
      expect(html).toContain(
        'value="' + structurePredecessor + '" selected=""',
      );
      expect(html).not.toContain('<option value="' + structureTask + '"');
      expect(html).not.toContain('Task from another plan');
      expect(html).not.toContain('aria-label="Status"');
      expect(html).not.toContain('aria-label="Progress %"');
    },
  );
  it('keeps a missing predecessor raw value visible without implying a reviewed relationship', () => {
    const values = { predecessor_id: ' unfinished task ' };
    const html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'dependency_add',
        values,
        source: structureTaskSource(),
        choices: structureChoices(),
        change: vi.fn(),
      }),
    );
    expect(html).toContain('Saved choice:  unfinished task ');
    expect(html).not.toContain(' follows ');
    expect(values.predecessor_id).toBe(' unfinished task ');
  });
  it('distinguishes an absent current edge from an unavailable graph without inventing dependency evidence', () => {
    const source = structureTaskSource();
    const choices = structureChoices();
    choices.dependencies = [];
    const values = { predecessor_id: structurePredecessor };
    let html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'dependency_remove',
        values,
        source,
        choices,
        change: vi.fn(),
      }),
    );
    expect(html).toContain(
      'Requested relationship: Original cabinet installation follows',
    );
    expect(html).toContain(
      'The selected relationship is not currently recorded.',
    );
    choices.dependencies = null;
    html = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'dependency_remove',
        values,
        source,
        choices,
        change: vi.fn(),
      }),
    );
    expect(html).toContain(
      'Current predecessor relationships are unavailable.',
    );
    expect(html).not.toContain(
      'The selected relationship is not currently recorded.',
    );
    expect(html).not.toContain(
      'The selected relationship is currently recorded.',
    );
  });
  it('renders readable original descriptions, exact progress, planned and actual dates, and notes with collapsed evidence', () => {
    const html = renderToStaticMarkup(
      createElement(OperationStructureSourceSummary, {
        source: structureTaskSource(),
        original: true,
      }),
    );
    expect(html).toContain('Original cabinet installation');
    expect(html).toContain('blocked · 25.000000% complete · high priority');
    expect(html).toContain('9007199254740993.000001');
    expect(html).toContain(
      '<strong>Description:</strong>   Complete original task description  ',
    );
    expect(html).toContain('<dt>Planned start</dt><dd>2026-12-24</dd>');
    expect(html).toContain('<dt>Actual start</dt><dd>2026-12-23</dd>');
    expect(html).toContain(
      '<strong>Blocked because:</strong>   Awaiting the original material delivery  ',
    );
    expect(html).toContain('  Original task notes\nSecond line  ');
    expect(html).toContain('<summary>Exact original source evidence</summary>');
    expect(html).not.toContain('<details open');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<button');
  });
  it('never adds current directory labels, plan/revision summaries or kept-reference proofs to protected original evidence', () => {
    const source = {
      ...structureTaskSource(),
      plan: {
        id: structurePlan,
        status: 'Hidden current plan status',
        notes: 'Hidden full execution plan',
      },
      draftRevision: { notes: 'Hidden current revision' },
      keptReferences: [
        { field: 'assigned_to', id: structureMember, eligible: true },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(OperationStructureSourceSummary, {
        source,
        original: true,
        choices: structureChoices(),
      }),
    );
    expect(html).not.toContain('Current eligible member');
    expect(html).not.toContain('Fit-out milestone');
    expect(html).not.toContain('Hidden current');
    expect(html).not.toContain('Hidden full');
    expect(html).not.toContain('keptReferences');
    expect(html).toContain('Recorded reference; see exact source evidence.');
    const current = renderToStaticMarkup(
      createElement(OperationStructureSourceSummary, {
        source: structureTaskSource(),
        choices: structureChoices(),
      }),
    );
    expect(current).toContain('Current eligible member');
    expect(current).toContain('Fit-out milestone');
  });
  it('renders unavailable/mismatched forms as immutable exact values and never performs lookup or mutation on render', () => {
    const fetch = vi.fn();
    const change = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const source = structureTaskSource();
    const values = newOperationStructureForm(
      'save_project_tasks',
      structureProject,
      structurePlan,
      source,
    );
    values.notes = '  held exact values  ';
    const immutable = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_tasks',
        values,
        source,
        choices: structureChoices(),
        readOnly: true,
        change,
      }),
    );
    expect(immutable).toContain('  held exact values  ');
    expect(immutable).not.toContain('<input');
    expect(immutable).not.toContain('<select');
    const mismatched = renderToStaticMarkup(
      createElement(OperationStructureFields, {
        operation: 'save_project_tasks',
        values,
        source: structureMilestoneSource(),
        choices: structureChoices(),
        change,
      }),
    );
    expect(mismatched).toContain('  held exact values  ');
    expect(mismatched).not.toContain('<input');
    expect(change).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
