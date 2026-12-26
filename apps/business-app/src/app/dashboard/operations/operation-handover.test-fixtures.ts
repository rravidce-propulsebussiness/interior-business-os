import {
  OPERATION_HANDOVER_DATE_POLICY,
  type OperationHandoverCommand,
  type OperationHandoverSource,
} from './operation-handover-types';
export const handoverOrg = '11111111-1111-4111-8111-111111111111';
export const handoverProject = '22222222-2222-4222-8222-222222222222';
export const handoverPlan = '33333333-3333-4333-8333-333333333333';
export const handoverId = '44444444-4444-4444-8444-444444444444';
export const handoverTemplate = '55555555-5555-4555-8555-555555555555';
export const handoverSubmission = '66666666-6666-4666-8666-666666666666';
export const handoverNewPlan = '77777777-7777-4777-8777-777777777777';
export const handoverNewId = '88888888-8888-4888-8888-888888888888';
export const handoverContext = handoverProject + ':' + 'a'.repeat(32);
export const handoverReady = () => ({
  tasks_complete: true,
  snags_resolved: true,
  final_passed: true,
  inspections_passed: true,
  critical_resolved: true,
  ready: true,
});
export const handoverChecklist = () => [
  {
    key: 'keys',
    label: 'Original keys delivered',
    required: true,
    result: 'not_checked' as const,
    note: '',
  },
  {
    key: 'care',
    label: 'Original care instructions',
    required: false,
    result: 'not_checked' as const,
    note: '',
  },
];
export const handoverSource = (): OperationHandoverSource => ({
  target: {
    handoverId,
    planId: handoverPlan,
    planVersion: 5,
    version: 3,
    context: handoverContext,
  },
  number: 'HO-1',
  planNumber: 'PLAN-1',
  planStatus: 'punch_list',
  templateId: handoverTemplate,
  status: 'draft',
  checklist: handoverChecklist(),
  values: {
    results: handoverChecklist().map(({ key, result, note }) => ({
      key,
      result,
      note,
    })),
    customer_notes: '',
    internal_notes: '',
    acknowledgement: '',
    commercial_review: '',
    materials_review: '',
    handover_date: '2026-12-23',
    warranty_start: '',
    warranty_end: '',
  },
  readiness: handoverReady(),
  datePolicy: OPERATION_HANDOVER_DATE_POLICY,
  actions: ['handover_save', 'handover_approve'],
  blockers: [],
});
export const handoverCreationSource = (): OperationHandoverSource => ({
  target: {
    handoverId: null,
    planId: handoverNewPlan,
    planVersion: 2,
    version: 0,
    context: handoverContext,
  },
  number: null,
  planNumber: 'PLAN-NEW',
  planStatus: 'planning',
  templateId: null,
  status: 'new',
  checklist: [],
  values: { ...handoverSource().values, results: [], handover_date: '' },
  readiness: handoverReady(),
  datePolicy: OPERATION_HANDOVER_DATE_POLICY,
  actions: ['handover_create'],
  blockers: [],
});
export const handoverCreate = (): Extract<
  OperationHandoverCommand,
  { operation: 'handover_create' }
> => ({
  operation: 'handover_create',
  projectId: handoverProject,
  target: handoverCreationSource().target,
  values: { plan_id: handoverNewPlan, template_id: handoverTemplate },
});
export const handoverSave = (): Extract<
  OperationHandoverCommand,
  { operation: 'handover_save' | 'handover_approve' }
> => ({
  operation: 'handover_save',
  projectId: handoverProject,
  target: handoverSource().target,
  values: {
    ...handoverSource().values,
    customer_notes: '  Exact raw customer note  ',
    internal_notes: '  Private staff note  ',
  },
});
export const handoverApproval = (): Extract<
  OperationHandoverCommand,
  { operation: 'handover_save' | 'handover_approve' }
> => ({
  operation: 'handover_approve',
  projectId: handoverProject,
  target: handoverSource().target,
  values: {
    ...handoverSource().values,
    results: handoverChecklist().map(({ key }) => ({
      key,
      result: 'pass',
      note: '  Exact original checklist note  ',
    })),
    commercial_review: '  Commercial position reviewed  ',
    materials_review: '  Physical materials reviewed  ',
  },
});
export const handoverDatabaseReceipt = (
  c: OperationHandoverCommand = handoverCreate(),
) => ({
  organization_id: handoverOrg,
  project_id: c.projectId,
  submission_id: handoverSubmission,
  operation: c.operation,
  target: c.target,
  values: c.values,
  result: {
    id: c.target.handoverId ?? handoverNewId,
    entity: 'handover_records',
    version: c.target.version + 1,
    status: c.operation === 'handover_approve' ? 'approved' : 'draft',
    planId: c.target.planId,
    planVersion:
      c.target.planVersion + (c.operation === 'handover_approve' ? 1 : 0),
    planStatus:
      c.operation === 'handover_approve'
        ? 'handed_over'
        : c.operation === 'handover_create'
          ? 'planning'
          : 'punch_list',
  },
});
export const handoverPayload = () => ({
  organization_id: handoverOrg,
  project_id: handoverProject,
  complete: true,
  can_submit: true,
  reason: null,
  creations: [handoverCreationSource()],
  sources: [handoverSource()],
  readiness: handoverReady(),
  templates: [
    {
      id: handoverTemplate,
      label: 'Current checklist template',
      version: 2,
      checklist: handoverChecklist().map(({ key, label, required }) => ({
        key,
        label,
        required,
      })),
    },
  ],
});
