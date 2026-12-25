import type {
  ProjectMaterialTransitionTarget,
  ProjectMaterialTransitionCommand,
  ProjectMaterialTransitionReceipt,
} from './project-material-transition-types';
import type { ProjectMaterialTransitionView } from './project-material-transition-model';
import {
  newProjectMaterialTransitionForm,
  projectMaterialTransitionExpectedState,
} from './project-material-transition-schema';
export const projectId = '11111111-1111-4111-8111-111111111111',
  organizationId = '22222222-2222-4222-8222-222222222222',
  materialId = '33333333-3333-4333-8333-333333333333',
  submissionId = '44444444-4444-4444-8444-444444444444',
  other = '55555555-5555-4555-8555-555555555555';
export const target: ProjectMaterialTransitionTarget = {
  materialId,
  item: 'Portland cement',
  quantity: '12.345',
  unit: 'bags',
  context: '66666666-6666-4666-8666-666666666666:' + 'a'.repeat(32),
  version: 3,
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
};
export const policy = {
  today: '2026-12-23',
  minDate: '2026-12-23',
  maxDate: '2027-12-23',
};
export const form = (): ProjectMaterialTransitionCommand['values'] => ({
  ...newProjectMaterialTransitionForm(),
  action: 'place_outside_order',
  reference: '  Supplier quote / PO 01  ',
  order_amount: ' 00123.40 ',
  delivery_date: policy.today,
  delivery_window: 'evening',
});
export const source = () => ({
  ...target,
  actions: ['place_outside_order'] as const,
  blockers: [],
  currentValues: newProjectMaterialTransitionForm(target),
});
export const provider = () => ({
  projectId,
  organizationId,
  access: { schemaVersion: 1 as const, complete: true, submit: true },
  sources: [{ ...source(), actions: [...source().actions] }],
  policy: { ...policy },
  reason: null,
});
export const nativeView = (): ProjectMaterialTransitionView => ({
  supported: true,
  projectId,
  materialId,
  token: 'a'.repeat(64),
  target: { ...target },
  currentTarget: { ...target },
  policy: { ...policy },
  values: form(),
  currentValues: newProjectMaterialTransitionForm(target),
  actions: ['place_outside_order'],
  status: 'draft',
  conflict: false,
  message: '',
  canSave: true,
  canSubmit: true,
  canStartCurrent: false,
  canStartFresh: false,
  submissionId: null,
  receipt: null,
});
export const receipt = (
  values = form(),
  original = target,
): ProjectMaterialTransitionReceipt => ({
  ok: true,
  operation: 'material_transition',
  projectId,
  materialId,
  submissionId,
  target: original,
  values: values,
  result: projectMaterialTransitionExpectedState(original, values)!,
});
export const doneView = (): ProjectMaterialTransitionView => ({
  ...nativeView(),
  status: 'done',
  canSave: false,
  canSubmit: false,
  canStartCurrent: true,
  currentTarget: { ...target, ...receipt().result, version: 5 },
  currentValues: newProjectMaterialTransitionForm({
    ...target,
    ...receipt().result,
    version: 5,
  }),
  actions: ['update_eta', 'confirm_received', 'order_amount'],
  submissionId,
  receipt: receipt(),
});
