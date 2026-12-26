import type {
  OperationHandoverAction,
  OperationHandoverCommand,
  OperationHandoverReceipt,
} from '../app/dashboard/operations/operation-handover-types';
export const user = '11111111-1111-4111-8111-111111111111';
export const org = '22222222-2222-4222-8222-222222222222';
export const project = '33333333-3333-4333-8333-333333333333';
export const handover = '44444444-4444-4444-8444-444444444444';
export const submissionId = '55555555-5555-4555-8555-555555555555';
export const plan = '66666666-6666-4666-8666-666666666666';
export const template = '77777777-7777-4777-8777-777777777777';
export const member = '88888888-8888-4888-8888-888888888888';
export function inputFor(
  operation: OperationHandoverAction,
): OperationHandoverCommand {
  const common = {
    projectId: project,
    target: {
      handoverId: operation === 'handover_create' ? null : handover,
      planId: plan,
      planVersion: 8,
      version: operation === 'handover_create' ? 0 : 4,
      context: org + ':' + 'a'.repeat(32),
    },
  };
  if (operation === 'handover_create')
    return {
      ...common,
      operation,
      values: { plan_id: plan, template_id: template },
    };
  return {
    ...common,
    operation,
    values: {
      results: [
        { key: 'finish', result: 'pass', note: '  Original checklist note\n' },
      ],
      customer_notes: '  Original customer note\n',
      internal_notes: 'Original internal note',
      acknowledgement: '',
      commercial_review: '  Reviewed commercial obligations  ',
      materials_review: '  Reconciled materials  ',
      handover_date: '',
      warranty_start: '',
      warranty_end: '',
    },
  };
}
export function receiptFor(
  command: OperationHandoverCommand,
): OperationHandoverReceipt {
  return {
    ...structuredClone(command),
    ok: true,
    submissionId,
    result: {
      id: handover,
      entity: 'handover_records',
      version: command.target.version + 1,
      status: command.operation === 'handover_approve' ? 'approved' : 'draft',
      planId: plan,
      planVersion:
        command.target.planVersion +
        (command.operation === 'handover_approve' ? 1 : 0),
      planStatus:
        command.operation === 'handover_approve'
          ? 'handed_over'
          : 'ready_for_handover',
    },
  };
}
export const input = inputFor('handover_approve');
export const receipt = receiptFor(input);
