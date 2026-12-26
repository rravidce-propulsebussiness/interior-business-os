import { newOperationHandoverForm } from './operation-handover-schema';
import type { ProtectedOriginalView } from '../protected-original-model';
import {
  operationHandoverCommand,
  type OperationHandoverRawForm,
  type OperationHandoverWorkspaceProps,
} from './operation-handover-model';
import type {
  OperationHandoverIdentity,
  OperationHandoverView,
} from './operation-handover-native';
import type {
  OperationHandoverAction,
  OperationHandoverForm,
  OperationHandoverReceipt,
  OperationHandoverSource,
} from './operation-handover-types';
export const handoverOrg = '11111111-1111-4111-8111-111111111111';
export const handoverProject = '22222222-2222-4222-8222-222222222222';
export const handoverPlan = '33333333-3333-4333-8333-333333333333';
export const handoverOtherPlan = '44444444-4444-4444-8444-444444444444';
export const handoverExistingPlan = '55555555-5555-4555-8555-555555555555';
export const handoverId = '66666666-6666-4666-8666-666666666666';
export const handoverTemplate = '77777777-7777-4777-8777-777777777777';
export const handoverSubmission = '88888888-8888-4888-8888-888888888888';
export const handoverCreatedId = '99999999-9999-4999-8999-999999999999';
export const handoverContext = handoverOrg + ':' + 'a'.repeat(32);
export function handoverWorkspace(): OperationHandoverWorkspaceProps {
  const readiness = {
    tasks_complete: true,
    snags_resolved: true,
    final_passed: true,
    inspections_passed: true,
    critical_resolved: true,
    ready: true,
  };
  const datePolicy = {
    blankDateBehavior: 'keep_existing',
    canClearDates: false,
  } as const;
  const blank = newOperationHandoverForm(
    'handover_save',
  ) as OperationHandoverForm;
  const creation = (
    planId: string,
    planNumber: string,
  ): OperationHandoverSource => ({
    target: {
      handoverId: null,
      planId,
      planVersion: 3,
      version: 0,
      context: handoverContext,
    },
    number: null,
    planNumber,
    planStatus: 'ready_for_handover',
    templateId: null,
    status: 'new',
    checklist: [],
    values: structuredClone(blank),
    readiness: { ...readiness },
    datePolicy,
    actions: ['handover_create'],
    blockers: [],
  });
  const checklist = [
    {
      key: 'keys_delivered',
      label: 'Original keys delivered',
      required: true,
      result: 'not_checked',
      note: '  Original keys note  ',
    },
    {
      key: 'warranty_documents',
      label: 'Original warranty documents',
      required: false,
      result: 'not_checked',
      note: '',
    },
  ] as const;
  const values: OperationHandoverForm = {
    results: checklist.map(({ key, result, note }) => ({ key, result, note })),
    customer_notes: '  Original customer note  ',
    internal_notes: '  Original internal note  ',
    acknowledgement: 'Walkthrough evidence pending confirmation',
    commercial_review: '  Original commercial review  ',
    materials_review: '  Original material review  ',
    handover_date: '2026-12-23',
    warranty_start: '2026-12-23',
    warranty_end: '2027-12-22',
  };
  return {
    organizationId: handoverOrg,
    projectId: handoverProject,
    access: { schemaVersion: 1, complete: true, view: true, submit: true },
    creations: [
      creation(handoverPlan, 'PLAN-A'),
      creation(handoverOtherPlan, 'PLAN-B'),
    ],
    sources: [
      {
        target: {
          handoverId,
          planId: handoverExistingPlan,
          planVersion: 7,
          version: 4,
          context: handoverContext,
        },
        number: 'HO-001',
        planNumber: 'PLAN-C',
        planStatus: 'ready_for_handover',
        templateId: handoverTemplate,
        status: 'draft',
        checklist: checklist.map((item) => ({ ...item })),
        values,
        readiness: { ...readiness },
        datePolicy,
        actions: ['handover_save', 'handover_approve'],
        blockers: [],
      },
    ],
    templates: [
      {
        id: handoverTemplate,
        label: 'Current handover template',
        version: 9,
        checklist: [
          {
            key: 'keys_delivered',
            label: 'Changed template keys label',
            required: false,
          },
          {
            key: 'warranty_documents',
            label: 'Changed template warranty label',
            required: true,
          },
        ],
      },
    ],
    readiness,
    reason: null,
  };
}
export function handoverIdentity(
  operation: OperationHandoverAction = 'handover_save',
  recordId?: string,
): OperationHandoverIdentity {
  return {
    operation,
    projectId: handoverProject,
    recordId:
      recordId ?? (operation === 'handover_create' ? handoverPlan : handoverId),
  };
}
export function handoverCompleteValues(
  operation: OperationHandoverAction,
): OperationHandoverRawForm {
  if (operation === 'handover_create')
    return { plan_id: handoverPlan, template_id: handoverTemplate };
  const values = structuredClone(handoverWorkspace().sources[0]!.values);
  if (operation === 'handover_approve')
    values.results = values.results.map((item) => ({
      ...item,
      result: item.key === 'keys_delivered' ? 'pass' : 'na',
    }));
  return values;
}
export function handoverNativeView(
  operation: OperationHandoverAction = 'handover_save',
  values: OperationHandoverRawForm | null = handoverCompleteValues(operation),
  recordId?: string,
): OperationHandoverView {
  const p = handoverWorkspace(),
    identity = handoverIdentity(operation, recordId);
  const source =
    operation === 'handover_create'
      ? p.creations.find((s) => s.target.planId === identity.recordId)!
      : p.sources.find((s) => s.target.handoverId === identity.recordId)!;
  const templates = operation === 'handover_create' ? p.templates : [];
  return {
    supported: true,
    ...identity,
    token: 'a'.repeat(64),
    target: structuredClone(source.target),
    currentTarget: structuredClone(source.target),
    values: values && structuredClone(values),
    currentValues: newOperationHandoverForm(operation, source),
    source: structuredClone(source),
    currentSource: structuredClone(source),
    templates: structuredClone(templates),
    currentTemplates: structuredClone(templates),
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit:
      !!values &&
      !!operationHandoverCommand(
        operation,
        handoverProject,
        source.target,
        values,
        source,
        templates,
      ),
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
export function handoverReceipt(
  view: OperationHandoverView,
  submissionId = handoverSubmission,
): OperationHandoverReceipt {
  const command = operationHandoverCommand(
    view.operation,
    view.projectId,
    view.target,
    view.values!,
    view.source,
    view.templates,
  );
  if (!command) throw Error('Fixture needs a complete original handover');
  return {
    ...command,
    ok: true,
    submissionId,
    result: {
      id: view.operation === 'handover_create' ? handoverCreatedId : handoverId,
      entity: 'handover_records',
      version: view.target.version + 1,
      status: view.operation === 'handover_approve' ? 'approved' : 'draft',
      planId: view.target.planId,
      planVersion:
        view.target.planVersion +
        (view.operation === 'handover_approve' ? 1 : 0),
      planStatus:
        view.operation === 'handover_approve'
          ? 'handed_over'
          : view.source.planStatus,
    },
  };
}

export function handoverSubmittedView(
  operation: OperationHandoverAction = 'handover_save',
): OperationHandoverView {
  const view = handoverNativeView(operation);
  return {
    ...view,
    status: 'pending',
    submissionId: handoverSubmission,
    canSave: false,
    canSubmit: false,
  };
}
export function handoverProtectedView(
  operation: OperationHandoverAction = 'handover_save',
  status: 'draft' | 'review' | 'done' = 'draft',
): ProtectedOriginalView & { source: OperationHandoverSource } {
  const view = handoverNativeView(operation);
  return {
    supported: true,
    ref: {
      family: 'operation_handover',
      sourceMenu: 'c'.repeat(64),
      operation,
      projectId: view.projectId,
      recordId: view.recordId,
    },
    token: 'd'.repeat(64),
    status,
    target: view.target,
    source: view.source,
    templates: view.templates,
    values: view.values,
    submissionId: status === 'draft' ? null : handoverSubmission,
    receipt: status === 'done' ? handoverReceipt(view) : null,
    attachments: null,
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: status === 'review',
    hasHistory: true,
    message: 'Original frozen handover remains read-only.',
  };
}
export function handoverLegacyProtectedView(
  family:
    | 'legacy_handover_creation'
    | 'legacy_handover_record' = 'legacy_handover_record',
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done' = 'draft',
): ProtectedOriginalView {
  return {
    supported: true,
    ref: {
      family,
      sourceMenu: 'e'.repeat(64),
      projectId: handoverProject,
      key: handoverSubmission,
    },
    token: 'f'.repeat(64),
    status,
    target: null,
    values: null,
    submissionId: handoverSubmission,
    receipt: null,
    attachments: null,
    readOnly: true,
    canSave: false,
    canSubmit: false,
    canCancel: false,
    canCheckReceipt: false,
    canRestore: false,
    canRequeue: false,
    hasHistory: false,
    message: 'Stored legacy handover evidence only.',
    legacyInput:
      family === 'legacy_handover_creation'
        ? {
            section: 'operation_create',
            projectId: handoverProject,
            values: {
              action: 'handover_create',
              input: {
                plan_id: ' unfinished plan ',
                template_id: ' raw template ',
              },
            },
          }
        : {
            section: 'operation_handover',
            projectId: handoverProject,
            values: {
              action: 'handover_save',
              input: {
                id: handoverId,
                results: [
                  {
                    key: 'original',
                    result: 'unfinished',
                    note: '  Original legacy note  ',
                  },
                ],
                handover_date: '2026-02-',
                acknowledgement: ' Evidence remains unconfirmed ',
              },
            },
          },
    legacyAcknowledgment:
      status === 'done'
        ? {
            kind: 'stored_legacy_evidence',
            remoteId: handoverId,
            acknowledgedVersion: 4,
            receipt: { status: 'saved legacy evidence' },
          }
        : null,
  };
}
