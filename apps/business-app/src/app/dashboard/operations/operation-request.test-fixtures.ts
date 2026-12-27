import type {
  OperationRequestCommand,
  OperationRequestSource,
} from './operation-request-types';
export const requestOrg = '11111111-1111-4111-8111-111111111111';
export const requestProject = '22222222-2222-4222-8222-222222222222';
export const requestId = '33333333-3333-4333-8333-333333333333';
export const requestStore = '44444444-4444-4444-8444-444444444444';
export const requestSite = '55555555-5555-4555-8555-555555555555';
export const requestVariant = '66666666-6666-4666-8666-666666666666';
export const requestItem = '77777777-7777-4777-8777-777777777777';
export const requestSubmission = '88888888-8888-4888-8888-888888888888';
export const requestConversion = '99999999-9999-4999-8999-999999999999';
export const requestContext = requestProject + ':' + 'a'.repeat(32);
export const requestCreate = (): OperationRequestCommand => ({
  operation: 'request_create',
  projectId: requestProject,
  target: { requestId: null, version: 0, context: requestContext },
  values: {
    source_location_id: requestStore,
    destination_location_id: requestSite,
    reason: '  Exact raw material request  ',
    items: [
      { variant_id: requestVariant, unit: 'sheet', quantity: '7.000000' },
    ],
  },
});
export const requestSource = (): OperationRequestSource => ({
  target: { requestId, version: 2, context: requestContext },
  requestNumber: 'MIR-1',
  status: 'submitted',
  sourceLocationId: requestStore,
  destinationLocationId: requestSite,
  reason: 'Original request',
  items: [
    {
      id: requestItem,
      variantId: requestVariant,
      unit: 'sheet',
      quantity: '7.000000',
      approvedQuantity: null,
    },
  ],
  actions: ['request_approve', 'request_reject', 'request_cancel'],
  blockers: [],
});
export const requestApproval = (): OperationRequestCommand => ({
  operation: 'request_approve',
  projectId: requestProject,
  target: requestSource().target,
  values: { items: [{ id: requestItem, approved_quantity: '3.000000' }] },
});
export const requestDatabaseReceipt = (command = requestCreate()) => ({
  organization_id: requestOrg,
  project_id: command.projectId,
  submission_id: requestSubmission,
  operation: command.operation,
  target: command.target,
  values: command.values,
  result: {
    id: requestId,
    entity: 'material_issue_requests',
    version: command.target.version + 1,
    status:
      command.operation === 'request_create'
        ? 'draft'
        : command.operation === 'request_submit'
          ? 'submitted'
          : command.operation === 'request_reject'
            ? 'rejected'
            : command.operation === 'request_cancel'
              ? 'cancelled'
              : 'approved',
  },
});
export const requestPayload = () => ({
  organization_id: requestOrg,
  project_id: requestProject,
  complete: true,
  can_submit: true,
  reason: null,
  creation: {
    target: requestCreate().target,
    requestNumber: null,
    status: 'new',
    sourceLocationId: null,
    destinationLocationId: null,
    reason: '',
    items: [],
    actions: ['request_create'],
    blockers: [],
  },
  sources: [requestSource()],
  choices: {
    stores: [
      {
        id: requestStore,
        label: 'Store',
        version: 2,
        kind: 'warehouse',
        projectId: null,
      },
    ],
    sites: [
      {
        id: requestSite,
        label: 'Project site',
        version: 1,
        kind: 'project_site',
        projectId: requestProject,
      },
    ],
    materials: [
      {
        id: requestVariant,
        label: 'Plywood',
        version: 3,
        conversionId: requestConversion,
        unit: 'sheet',
      },
    ],
  },
});
