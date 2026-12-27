import type {
  OperationPlanAction,
  OperationPlanCommand,
  OperationPlanReceipt,
} from '../app/dashboard/operations/operation-plan-types';

export const user = '11111111-1111-4111-8111-111111111111';
export const org = '22222222-2222-4222-8222-222222222222';
export const project = '33333333-3333-4333-8333-333333333333';
export const contract = '44444444-4444-4444-8444-444444444444';
export const submissionId = '55555555-5555-4555-8555-555555555555';
export const plan = '66666666-6666-4666-8666-666666666666';
export const revision = '77777777-7777-4777-8777-777777777777';
export const member = '88888888-8888-4888-8888-888888888888';
export const estimate = '99999999-9999-4999-8999-999999999999';

export function inputFor(operation: OperationPlanAction): OperationPlanCommand {
  const common = {
    projectId: project,
    target: {
      contractId: contract,
      planId: operation === 'plan_create' ? null : plan,
      revisionId:
        operation === 'plan_approve' || operation === 'plan_refresh'
          ? revision
          : null,
      planVersion: operation === 'plan_create' ? 0 : 8,
      revisionVersion:
        operation === 'plan_approve' || operation === 'plan_refresh' ? 4 : 0,
      context: org + ':' + 'a'.repeat(32),
    },
  };
  if (operation === 'plan_create')
    return {
      ...common,
      operation,
      values: {
        contract_id: contract,
        manager_id: member,
        planned_start: '2026-12-24',
        planned_end: '2027-01-31',
        notes: '  Original execution plan\n',
      },
    };
  if (operation === 'plan_revise')
    return { ...common, operation, values: { notes: '  Original revision\n' } };
  if (operation === 'plan_status')
    return {
      ...common,
      operation,
      values: { status: 'in_progress', reason: '  Approved work can start\n' },
    };
  return { ...common, operation, values: {} };
}

export function receiptFor(
  command: OperationPlanCommand,
): OperationPlanReceipt {
  const created = command.operation === 'plan_create';
  const revised = command.operation === 'plan_revise';
  const status = command.operation === 'plan_status';
  const approved = command.operation === 'plan_approve';
  const revisionVersion =
    created || revised ? 1 : status ? null : command.target.revisionVersion + 1;
  const planVersion =
    command.target.planVersion + (created || revised || status ? 1 : 0);
  const planStatus = status ? 'in_progress' : 'planning';
  return {
    ...structuredClone(command),
    ok: true,
    submissionId,
    result: {
      id: created || status ? plan : revision,
      entity:
        created || status ? 'execution_plans' : 'execution_plan_revisions',
      version: created || status ? planVersion : revisionVersion!,
      status: created || status ? planStatus : approved ? 'approved' : 'draft',
      planId: plan,
      planVersion,
      planStatus,
      revisionId: status ? null : revision,
      revisionVersion,
      revisionStatus: status ? null : approved ? 'approved' : 'draft',
      estimateRevisionId: status ? null : estimate,
      scopeFingerprint: status ? null : 'b'.repeat(32),
      supersededRevision: null,
    },
  };
}
export const input = inputFor('plan_approve');
export const receipt = receiptFor(input);
