import type {
  OperationRequestAction,
  OperationRequestCommand,
  OperationRequestReceipt,
} from '../app/dashboard/operations/operation-request-types';

export const user = '11111111-1111-4111-8111-111111111111';
export const org = '22222222-2222-4222-8222-222222222222';
export const project = '33333333-3333-4333-8333-333333333333';
export const request = '44444444-4444-4444-8444-444444444444';
export const submissionId = '55555555-5555-4555-8555-555555555555';
export const sourceLocation = '66666666-6666-4666-8666-666666666666';
export const destinationLocation = '77777777-7777-4777-8777-777777777777';
export const variant = '88888888-8888-4888-8888-888888888888';
export const item = '99999999-9999-4999-8999-999999999999';
const context = org + ':' + 'a'.repeat(32);

export function inputFor(
  operation: OperationRequestAction,
): OperationRequestCommand {
  const common = {
    projectId: project,
    target: {
      requestId: operation === 'request_create' ? null : request,
      version: operation === 'request_create' ? 0 : 4,
      context,
    },
  };
  if (operation === 'request_create')
    return {
      ...common,
      operation,
      values: {
        source_location_id: sourceLocation,
        destination_location_id: destinationLocation,
        reason: '  Original material request\n',
        items: [{ variant_id: variant, unit: 'bag', quantity: '2.500000' }],
      },
    };
  if (operation === 'request_approve')
    return {
      ...common,
      operation,
      values: { items: [{ id: item, approved_quantity: '1.2500' }] },
    };
  if (operation === 'request_submit')
    return { ...common, operation, values: {} };
  return { ...common, operation, values: { reason: '  Original reason\n' } };
}

export function receiptFor(
  command: OperationRequestCommand,
): OperationRequestReceipt {
  const status = {
    request_create: 'draft',
    request_submit: 'submitted',
    request_approve: 'approved',
    request_reject: 'rejected',
    request_cancel: 'cancelled',
  } as const;
  return {
    ...structuredClone(command),
    ok: true,
    submissionId,
    result: {
      id: request,
      entity: 'material_issue_requests',
      version: command.target.version + 1,
      status: status[command.operation],
    },
  };
}
export const input = inputFor('request_approve');
export const receipt = receiptFor(input);
