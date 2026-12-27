import { describe, expect, it } from 'vitest';
import {
  operationStructureCommand,
  operationStructureEmptyChoices,
  operationStructureIdentitySchema,
  operationStructureIndex,
  operationStructureOriginalSource,
  operationStructureOriginalSourceSchema,
  operationStructureReceiptMatches,
  operationStructureReceiptSchema,
  operationStructureSourceSchema,
  sameOperationStructureChoices,
  selectOperationStructure,
  validateOperationStructureSubmission,
} from './operation-structure-model';
import {
  decodeOperationStructureView,
  operationStructureTargetBelongs,
} from './operation-structure-native';
import { OPERATION_STRUCTURE_ACTIONS } from './operation-structure-types';
import { operationStructureOriginalSchema } from './operation-structure-command';
import {
  structureChoices,
  structureContract,
  structureId,
  structureIdentity,
  structureMember,
  structurePlan,
  structurePredecessor,
  structureProject,
  structureQuotation,
  structureReceipt,
  structureScope,
  structureSource,
  structureSubmission,
  structureTask,
  structureView,
  structureWorkspace,
} from './operation-structure-ui.test-fixtures';

describe('validated structure sources, effective values and exact receipts', () => {
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'validates the complete %s source and exact original receipt',
    (operation) => {
      const identity = structureIdentity(operation),
        view = structureView(identity);
      const index = operationStructureIndex(structureWorkspace(operation));
      expect(index).not.toBeNull();
      expect(selectOperationStructure(index, identity)?.source.target).toEqual(
        view.target,
      );
      expect(decodeOperationStructureView(view, identity)).toEqual(view);
      const original = operationStructureCommand(
        operation,
        structureProject,
        view.target,
        view.values!,
        view.currentSource!,
        view.currentChoices,
      )!;
      expect(original).not.toBeNull();
      expect(
        operationStructureReceiptMatches(
          structureReceipt(view),
          original,
          structureSubmission,
          view.source,
        ),
      ).toBe(true);
    },
  );
  it.each([
    'save_work_packages',
    'save_project_milestones',
    'save_project_tasks',
  ] as const)(
    'retains separate %s creation identities without putting the local ID in the canonical command',
    (operation) => {
      const a = structureIdentity(operation, 'creation', structureId(90)),
        b = structureIdentity(operation, 'creation', structureId(91));
      const index = operationStructureIndex(structureWorkspace(operation));
      expect(selectOperationStructure(index, a)?.scope).not.toBe(
        selectOperationStructure(index, b)?.scope,
      );
      const view = structureView(a),
        original = operationStructureCommand(
          operation,
          structureProject,
          view.target,
          view.values!,
        )!;
      expect(original.target.recordId).toBeNull();
      expect(JSON.stringify(original)).not.toContain(a.recordId);
      expect(
        operationStructureReceiptMatches(
          structureReceipt(view),
          original,
          structureSubmission,
          view.source,
        ),
      ).toBe(true);
      expect(
        operationStructureTargetBelongs({ ...a, mode: 'record' }, view.target),
      ).toBe(false);
      expect(
        operationStructureIdentitySchema.safeParse({
          ...a,
          operation: 'dependency_add',
        }).success,
      ).toBe(false);
    },
  );
  it('strictly projects public originals without target, plan, revision, choices, proofs or labels', () => {
    const source = structureSource('save_project_tasks');
    const original = operationStructureOriginalSource(source);
    expect(Object.keys(original).sort()).toEqual([
      'entity',
      'fieldPolicy',
      'record',
    ]);
    for (const extra of [
      'target',
      'plan',
      'draftRevision',
      'choices',
      'keptReferences',
      'labels',
    ])
      expect(
        operationStructureOriginalSourceSchema.safeParse({
          ...original,
          [extra]: {},
        }).success,
      ).toBe(false);
  });
  it('keeps narrow entity-only reading complete without exposing current authoring inventories', () => {
    const context = structureWorkspace();
    context.access.executionView = false;
    context.access.submit = false;
    context.creations = [];
    context.sources = [];
    context.choices = operationStructureEmptyChoices();
    const narrow = operationStructureIndex(context);
    expect(narrow).not.toBeNull();
    expect(selectOperationStructure(narrow, structureIdentity())).toBeNull();
    context.sources = [structureSource('save_project_tasks')];
    expect(operationStructureIndex(context)).toBeNull();
    context.sources = [];
    context.choices.members = [];
    expect(operationStructureIndex(context)).toBeNull();
    const view = structureView();
    view.status = 'done';
    view.submissionId = structureSubmission;
    view.receipt = structureReceipt(view);
    view.canSave = false;
    view.canSubmit = false;
    view.currentSource = null;
    view.currentTarget = null;
    view.currentValues = null;
    view.currentChoices = operationStructureEmptyChoices();
    expect(
      decodeOperationStructureView(view, structureIdentity()).receipt,
    ).toEqual(view.receipt);
  });
  it('rejects mixed owners, duplicated sources, target corruption and oversized current contexts', () => {
    const context = structureWorkspace();
    context.sources[0]!.record!.organization_id = structureId(88);
    expect(operationStructureIndex(context)).toBeNull();
    const duplicate = structureWorkspace();
    duplicate.sources.push(structuredClone(duplicate.sources[0]!));
    expect(operationStructureIndex(duplicate)).toBeNull();
    const badPlan = structureWorkspace();
    badPlan.sources[0]!.plan.version++;
    expect(operationStructureIndex(badPlan)).toBeNull();
    expect(
      operationStructureIndex({
        ...structureWorkspace(),
        reason: 'x'.repeat(1048577),
      }),
    ).toBeNull();
    const padded = structureWorkspace();
    const record = padded.sources[0]!.record!;
    if ('title' in record)
      record.title = ' '.repeat(500) + 'Valid padded title';
    expect(operationStructureIndex(padded)).not.toBeNull();
  });
  it('accepts choice reordering but retains the distinction between unavailable and authorized empty', () => {
    const a = structureChoices(),
      b = structuredClone(a);
    b.tasks!.reverse();
    b.workPackages!.reverse();
    expect(sameOperationStructureChoices(a, b)).toBe(true);
    a.members = null;
    b.members = [];
    expect(sameOperationStructureChoices(a, b)).toBe(false);
  });
  it('validates blank dates against the saved dates without changing raw strings', () => {
    const view = structureView();
    if (!view.values || !('planned_start' in view.values)) throw Error();
    view.values.planned_start = '';
    view.values.planned_end = '2026-01-01';
    const original = {
      operation: view.operation,
      projectId: view.projectId,
      target: view.target,
      values: view.values,
    };
    expect(operationStructureOriginalSchema.safeParse(original).success).toBe(
      true,
    );
    expect(() =>
      validateOperationStructureSubmission(
        original,
        view.currentSource!,
        view.currentChoices,
      ),
    ).toThrow('effective planned end');
    expect(view.values.planned_start).toBe('');
    view.values.planned_end = '';
    expect(
      validateOperationStructureSubmission(
        original,
        view.currentSource!,
        view.currentChoices,
      ).values,
    ).toEqual(view.values);
  });
  it('uses only an exact eligible kept-reference proof when the assignee directory is unavailable', () => {
    const view = structureView();
    if (!view.values || !('assigned_to' in view.values)) throw Error();
    view.values.assigned_to = '';
    view.currentChoices.members = null;
    view.currentSource!.keptReferences = [
      { field: 'assigned_to', id: structureMember, eligible: true },
    ];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource!,
        view.currentChoices,
      ),
    ).not.toBeNull();
    view.currentSource!.keptReferences[0]!.eligible = false;
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource!,
        view.currentChoices,
      ),
    ).toBeNull();
    view.currentSource!.keptReferences[0]!.eligible = true;
    view.values.assigned_to = structureId(88);
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource!,
        view.currentChoices,
      ),
    ).toBeNull();
    view.currentSource!.keptReferences[0]!.id = structureId(88);
    expect(
      operationStructureSourceSchema.safeParse(view.currentSource).success,
    ).toBe(false);
  });
  it('binds a kept commercial reference to both its original UUID and source type', () => {
    const view = structureView(structureIdentity('save_work_packages'));
    if (
      view.currentSource?.entity !== 'work_packages' ||
      !view.currentSource.record ||
      !view.values ||
      !('source_type' in view.values)
    )
      throw Error();
    view.currentSource.record.source_type = 'quotation';
    view.currentSource.record.source_id = structureQuotation;
    view.source = operationStructureOriginalSource(view.currentSource);
    view.values.source_type = 'quotation';
    view.values.source_id = '';
    view.currentChoices.commercialSources = null;
    view.currentSource.keptReferences = [
      {
        field: 'source_id',
        id: structureQuotation,
        sourceType: 'quotation',
        eligible: true,
      },
    ];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource,
        view.currentChoices,
      ),
    ).not.toBeNull();
    view.values.source_type = 'change_order';
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource,
        view.currentChoices,
      ),
    ).toBeNull();
    view.values.source_type = 'manual';
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource,
        view.currentChoices,
      ),
    ).toBeNull();
  });
  it('binds kept scopes to the original source pair and requires visible current metadata for changed normalization', () => {
    const view = structureView(structureIdentity('save_work_packages'));
    if (
      view.currentSource?.entity !== 'work_packages' ||
      !view.currentSource.record ||
      !view.values ||
      !('scope_id' in view.values)
    )
      throw Error();
    Object.assign(view.currentSource.record, {
      scope_id: structureScope,
      source_type: 'quotation',
      source_id: structureQuotation,
    });
    view.source = operationStructureOriginalSource(view.currentSource);
    view.values.scope_id = '';
    view.currentChoices.scopes = null;
    view.currentChoices.commercialSources = null;
    view.currentSource.keptReferences = [
      {
        field: 'scope_id',
        id: structureScope,
        sourceType: 'quotation',
        sourceId: structureQuotation,
        eligible: true,
      },
    ];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource,
        view.currentChoices,
      ),
    ).not.toBeNull();
    view.currentSource.keptReferences[0]!.eligible = false;
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
        view.currentSource,
        view.currentChoices,
      ),
    ).toBeNull();
    view.currentChoices.scopes = [
      {
        id: structureScope,
        contractId: structureContract,
        revisionId: structureId(70),
        sourceType: 'change_order',
        sourceId: structureId(71),
        label: 'Current replacement source',
      },
    ];
    const original = operationStructureCommand(
      view.operation,
      view.projectId,
      view.target,
      view.values,
      view.currentSource,
      view.currentChoices,
    )!;
    expect(original).not.toBeNull();
    expect(original.values).toEqual(view.values);
    expect(
      operationStructureReceiptMatches(
        structureReceipt(view),
        original,
        structureSubmission,
        view.source,
      ),
    ).toBe(true);
  });
  it('checks complete predecessor graphs for transitive cycles and current plan membership', () => {
    const view = structureView(structureIdentity('dependency_add'));
    view.currentChoices.tasks!.push({
      id: structureId(65),
      planId: structurePlan,
      label: 'Middle task',
      version: 1,
      status: 'todo',
    });
    view.currentChoices.dependencies = [
      {
        id: structureId(66),
        planId: structurePlan,
        taskId: structurePredecessor,
        predecessorId: structureId(65),
        version: 1,
      },
      {
        id: structureId(67),
        planId: structurePlan,
        taskId: structureId(65),
        predecessorId: structureTask,
        version: 1,
      },
    ];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values!,
        view.currentSource!,
        view.currentChoices,
      ),
    ).toBeNull();
    view.currentChoices.dependencies = null;
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values!,
        view.currentSource!,
        view.currentChoices,
      ),
    ).toBeNull();
    view.currentChoices.dependencies = [];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values!,
        view.currentSource!,
        view.currentChoices,
      ),
    ).not.toBeNull();
    view.currentSource!.actions = ['save_project_tasks'];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values!,
        view.currentSource!,
        view.currentChoices,
      ),
    ).toBeNull();
  });
  it('keeps the canonical save permissions distinct from the dependency open-plan restriction', () => {
    const view = structureView();
    view.currentSource!.plan.status = 'completed';
    view.currentSource!.actions = ['save_project_tasks'];
    expect(
      operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values!,
        view.currentSource!,
        view.currentChoices,
      ),
    ).not.toBeNull();
    view.currentSource!.actions = ['dependency_add'];
    expect(
      operationStructureSourceSchema.safeParse(view.currentSource).success,
    ).toBe(false);
  });
  it.each(['dependency_add', 'dependency_remove'] as const)(
    'requires a task version increase for %s even when the edge operation is a no-op',
    (operation) => {
      const view = structureView(structureIdentity(operation)),
        receipt = structureReceipt(view);
      const original = operationStructureCommand(
        operation,
        view.projectId,
        view.target,
        view.values!,
      )!;
      expect(
        operationStructureReceiptMatches(
          receipt,
          original,
          structureSubmission,
          view.source,
        ),
      ).toBe(true);
      const unchanged = structuredClone(receipt);
      unchanged.result.version--;
      unchanged.result.record.version--;
      expect(operationStructureReceiptSchema.safeParse(unchanged).success).toBe(
        false,
      );
      for (const key of ['planVersion', 'revisionVersion'] as const) {
        const changed = structuredClone(receipt);
        changed.result[key]++;
        expect(operationStructureReceiptSchema.safeParse(changed).success).toBe(
          false,
        );
      }
      const changedTask = structuredClone(receipt);
      if ('status' in changedTask.result.record)
        changedTask.result.record.status = 'todo';
      expect(
        operationStructureReceiptMatches(
          changedTask,
          original,
          structureSubmission,
          view.source,
        ),
      ).toBe(false);
    },
  );
  it('rejects receipts that clear omitted optional fields, alter immutable row fields, or acknowledge a different original', () => {
    const view = structureView();
    if (!view.values || !('notes' in view.values)) throw Error();
    view.values.notes = '';
    const receipt = structureReceipt(view),
      original = operationStructureCommand(
        view.operation,
        view.projectId,
        view.target,
        view.values,
      )!;
    expect(
      operationStructureReceiptMatches(
        receipt,
        original,
        structureSubmission,
        view.source,
      ),
    ).toBe(true);
    for (const patch of [
      { notes: '' },
      { created_by: structureId(80) },
      { organization_id: structureId(81) },
    ]) {
      const altered = structuredClone(receipt);
      Object.assign(altered.result.record, patch);
      expect(
        operationStructureReceiptMatches(
          altered,
          original,
          structureSubmission,
          view.source,
        ),
      ).toBe(false);
    }
    const different = structuredClone(receipt);
    different.submissionId = structureId(82);
    expect(
      operationStructureReceiptMatches(
        different,
        original,
        structureSubmission,
        view.source,
      ),
    ).toBe(false);
  });
});
