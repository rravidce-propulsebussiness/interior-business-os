import type {
  ProjectMaterialTransitionCommand,
  ProjectMaterialTransitionReceipt,
} from '../app/dashboard/projects/project-material-transition-types';
export const user = '11111111-1111-4111-8111-111111111111';
export const org = '22222222-2222-4222-8222-222222222222';
export const projectId = '33333333-3333-4333-8333-333333333333';
export const materialId = '44444444-4444-4444-8444-444444444444';
export const submissionId = '55555555-5555-4555-8555-555555555555';
export const input: ProjectMaterialTransitionCommand = {
  operation: 'material_transition',
  projectId,
  target: {
    materialId,
    item: 'Cement',
    quantity: '10.000',
    unit: 'bags',
    context: materialId + ':' + 'a'.repeat(32),
    version: 2,
    status: 'approved',
    source: 'undecided',
    reference: '',
    deliveryDate: null,
    deliveryWindow: null,
    orderAmount: null,
    receivedQuantity: null,
    decisionNote: null,
    marketplaceOrderId: null,
    marketplaceStatus: null,
  },
  values: {
    action: 'place_outside_order',
    decision_note: '  Original unused note\n',
    reference: '  Supplier / order 001  ',
    delivery_date: '2026-12-24',
    delivery_window: 'morning',
    order_amount: ' 00123.40 ',
    received_quantity: ' Unfinished quantity ',
  },
};
export const receipt: ProjectMaterialTransitionReceipt = {
  ok: true,
  operation: 'material_transition',
  projectId,
  materialId,
  submissionId,
  target: structuredClone(input.target),
  values: structuredClone(input.values),
  result: {
    status: 'ordered',
    source: 'outside',
    reference: 'Supplier / order 001',
    deliveryDate: '2026-12-24',
    deliveryWindow: 'morning',
    orderAmount: '123.40',
    receivedQuantity: null,
    decisionNote: null,
    marketplaceOrderId: null,
    marketplaceStatus: null,
  },
};
