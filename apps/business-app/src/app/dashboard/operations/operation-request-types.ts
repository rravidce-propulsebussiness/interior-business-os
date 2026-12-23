/** Material issue requests allocate demand; stock movements remain separate commands. */
export const OPERATION_REQUEST_ACTIONS = [
  'request_create',
  'request_submit',
  'request_approve',
  'request_reject',
  'request_cancel',
] as const;
export type OperationRequestAction = (typeof OPERATION_REQUEST_ACTIONS)[number];
export const OPERATION_REQUEST_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'partially_issued',
  'fully_issued',
  'rejected',
  'cancelled',
] as const;
export type OperationRequestStatus =
  (typeof OPERATION_REQUEST_STATUSES)[number];
export const OPERATION_REQUEST_MAX_ITEMS = 100;
export const OPERATION_REQUEST_MAX_SOURCES = 250;
export const OPERATION_REQUEST_MAX_CHOICES = 250;
export const OPERATION_REQUEST_MAX_VERSION = 2147483646;
export const OPERATION_REQUEST_MAX_BYTES = 131072;

export type OperationRequestTarget = {
  /** Creation reviews the project and complete choices, before a request exists. */
  requestId: string | null;
  version: number;
  context: string;
};
export type OperationRequestCreateForm = {
  source_location_id: string;
  destination_location_id: string;
  reason: string;
  items: { variant_id: string; unit: string; quantity: string }[];
};
export type OperationRequestApproveForm = {
  items: { id: string; approved_quantity: string }[];
};
export type OperationRequestReasonForm = { reason: string };
export type OperationRequestSubmitForm = Record<string, never>;
export type OperationRequestForm =
  | OperationRequestCreateForm
  | OperationRequestApproveForm
  | OperationRequestReasonForm
  | OperationRequestSubmitForm;
type Original<Operation extends OperationRequestAction, Values> = {
  operation: Operation;
  projectId: string;
  target: OperationRequestTarget;
  values: Values;
};
export type OperationRequestCommand =
  | Original<'request_create', OperationRequestCreateForm>
  | Original<'request_submit', OperationRequestSubmitForm>
  | Original<'request_approve', OperationRequestApproveForm>
  | Original<'request_reject' | 'request_cancel', OperationRequestReasonForm>;
export type OperationRequestResult = {
  id: string;
  entity: 'material_issue_requests';
  version: number;
  status: OperationRequestStatus;
};
export type OperationRequestReceipt = OperationRequestCommand & {
  ok: true;
  submissionId: string;
  result: OperationRequestResult;
};
export type OperationRequestItem = {
  id: string;
  variantId: string;
  unit: string;
  quantity: string;
  approvedQuantity: string | null;
};
export type OperationRequestSource = {
  target: OperationRequestTarget;
  requestNumber: string | null;
  status: 'new' | OperationRequestStatus;
  sourceLocationId: string | null;
  destinationLocationId: string | null;
  reason: string;
  items: OperationRequestItem[];
  actions: OperationRequestAction[];
  blockers: string[];
};
export type OperationRequestLocation = {
  id: string;
  label: string;
  version: number;
  kind: 'central_store' | 'warehouse' | 'workshop' | 'project_site' | 'other';
  projectId: string | null;
};
export type OperationRequestMaterial = {
  id: string;
  label: string;
  version: number;
  conversionId: string;
  unit: string;
};
export type OperationRequestChoices = {
  stores: OperationRequestLocation[];
  sites: OperationRequestLocation[];
  materials: OperationRequestMaterial[];
};
export type OperationRequestContext = {
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  creation: OperationRequestSource | null;
  sources: OperationRequestSource[];
  choices: OperationRequestChoices;
  reason: string | null;
};
