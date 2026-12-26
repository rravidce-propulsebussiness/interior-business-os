/** Retained snags preserve the canonical seven existing user actions. */
export const OPERATION_SNAG_ACTIONS = [
  'snag_create',
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
] as const;
export type OperationSnagAction = (typeof OPERATION_SNAG_ACTIONS)[number];
export type OperationSnagRecordAction = Exclude<
  OperationSnagAction,
  'snag_create'
>;
export type OperationSnagTransitionAction = Exclude<
  OperationSnagRecordAction,
  'snag_assign'
>;
export const OPERATION_SNAG_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'ready_for_review',
  'verified',
  'reopened',
  'closed',
] as const;
export type OperationSnagStatus = (typeof OPERATION_SNAG_STATUSES)[number];
export const OPERATION_SNAG_PRIORITIES = [
  'low',
  'medium',
  'high',
  'critical',
] as const;
export type OperationSnagPriority = (typeof OPERATION_SNAG_PRIORITIES)[number];
export const OPERATION_SNAG_MAX_RECORDS = 500;
export const OPERATION_SNAG_MAX_CHOICES = 500;
export const OPERATION_SNAG_MAX_CONTEXT_BYTES = 1048576;
export const OPERATION_SNAG_MAX_ORIGINAL_BYTES = 131072;
export const OPERATION_SNAG_MAX_RETAINED_BYTES = 2097152;
export const OPERATION_SNAG_MAX_INDEX_BYTES = 2097152;
export const OPERATION_SNAG_MAX_INDEX_ENTRIES = 4501;
export const OPERATION_SNAG_MAX_CANONICAL_BYTES = 20000;
export const OPERATION_SNAG_MAX_VERSION = 2147483646;
export const OPERATION_SNAG_RAW_SHORT = 128;
export const OPERATION_SNAG_RAW_TEXT = 32768;
export const OPERATION_SNAG_POST_HANDOVER_DOMAIN =
  'operation-snag-post-handover-v1\n';
export const OPERATION_SNAG_FIELD_POLICY = {
  creationTitle: 'javascript_trim',
  blankResolution: 'keep_existing',
  blankVerification: 'keep_existing',
  blankAssignment: 'clear',
  canClearEvidence: false,
  canEditCreationReferences: false,
} as const;
export type OperationSnagScope = {
  organizationId: string;
  projectId: string;
  actorId: string;
};
export type OperationSnagIdentity =
  | {
      operation: 'snag_create';
      projectId: string;
      mode: 'creation';
      recordId: string;
    }
  | {
      operation: OperationSnagRecordAction;
      projectId: string;
      mode: 'record';
      recordId: string;
    };
export type OperationSnagCreateForm = {
  project_id: string;
  title: string;
  description: string;
  priority: string;
};
export type OperationSnagAssignForm = {
  assigned_to: string;
  vendor_id: string;
};
export type OperationSnagTransitionForm = {
  status: string;
  resolution: string;
  verification: string;
};
export type OperationSnagForm =
  | OperationSnagCreateForm
  | OperationSnagAssignForm
  | OperationSnagTransitionForm;

/** An existing snag is readable even when its original references are not. */
export type OperationSnagRecord = {
  id: string;
  organization_id: string;
  project_id: string;
  area_id: string | null;
  task_id: string | null;
  inspection_id: string | null;
  number: string;
  title: string;
  description: string;
  priority: OperationSnagPriority;
  assigned_to: string | null;
  vendor_id: string | null;
  due_date: string | null;
  status: OperationSnagStatus;
  resolution: string;
  verification: string;
  post_handover: boolean;
  version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type OperationSnagReferenceKind = 'member' | 'vendor';
/** Kept proofs authorize only the already disclosed ID in the exact original row. */
export type OperationSnagReferenceProof = {
  kind: OperationSnagReferenceKind;
  id: string;
  version: number | null;
  context: string;
} & (
  | { origin: 'directory'; recordId: null; recordVersion: null }
  | { origin: 'kept'; recordId: string; recordVersion: number }
);
export type OperationSnagReferenceFragment = {
  baseContext: string;
  proof: OperationSnagReferenceProof;
  eligible: true;
  /** Kept IDs never disclose a previously inaccessible directory label. */
  body: { label: string | null };
};
export type OperationSnagFragments = {
  member: OperationSnagReferenceFragment | null;
  vendor: OperationSnagReferenceFragment | null;
};
export type OperationSnagSelection = {
  member: OperationSnagReferenceProof | null;
  vendor: OperationSnagReferenceProof | null;
};
export type OperationSnagCreateTarget = {
  snagId: null;
  version: 0;
  context: string;
  selection: null;
};
export type OperationSnagRecordTarget = {
  snagId: string;
  version: number;
  context: string;
  selection: null;
};
export type OperationSnagAssignTarget = {
  snagId: string;
  version: number;
  context: string;
  selection: OperationSnagSelection;
};
export type OperationSnagTarget =
  | OperationSnagCreateTarget
  | OperationSnagRecordTarget
  | OperationSnagAssignTarget;
export type OperationSnagPostHandoverCommitment = {
  version: 1;
  sha256: string;
};
export type OperationSnagPostHandoverWitness = {
  nonce: string;
  inputsText: string;
};
export type OperationSnagPostHandoverInputs = { post_handover: boolean };
export type OperationSnagCreationBase = {
  context: string;
  canCreate: boolean;
  blockers: string[];
  postHandoverCommitment: OperationSnagPostHandoverCommitment;
};
export type OperationSnagAssignAuthority = {
  operation: 'snag_assign';
  target: OperationSnagRecordTarget;
  /** All newly selected and kept fragments bind this same assignment authority. */
  baseContext: string;
  keptReferences: OperationSnagFragments;
};
export type OperationSnagTransitionAuthority = {
  operation: OperationSnagTransitionAction;
  target: OperationSnagRecordTarget;
};
export type OperationSnagRecordAuthority =
  OperationSnagAssignAuthority | OperationSnagTransitionAuthority;
export type OperationSnagRecordEntry = {
  record: OperationSnagRecord;
  actions: OperationSnagRecordAuthority[];
  blockers: string[];
};
export type OperationSnagChoices = {
  members: OperationSnagReferenceFragment[] | null;
  vendors: OperationSnagReferenceFragment[] | null;
};
/** Hash and byte fields are native storage metadata, never server authorization. */
export type OperationSnagChoiceMetadata = {
  baseContext: string;
  proof: OperationSnagReferenceProof;
  eligible: true;
  label: string;
  fragmentHash: string;
  fragmentBytes: number;
};
export type OperationSnagChoiceIndex = {
  members: OperationSnagChoiceMetadata[] | null;
  vendors: OperationSnagChoiceMetadata[] | null;
};
export type OperationSnagCreationSource = OperationSnagScope & {
  operation: 'snag_create';
  fieldPolicy: typeof OPERATION_SNAG_FIELD_POLICY;
  target: OperationSnagCreateTarget;
  base: OperationSnagCreationBase;
};
export type OperationSnagAssignmentReview = OperationSnagScope & {
  operation: 'snag_assign';
  fieldPolicy: typeof OPERATION_SNAG_FIELD_POLICY;
  record: OperationSnagRecord;
  base: OperationSnagAssignAuthority;
  fragments: OperationSnagFragments;
};
export type OperationSnagAssignmentSource = OperationSnagAssignmentReview & {
  target: OperationSnagAssignTarget;
};
export type OperationSnagTransitionSource = OperationSnagScope & {
  operation: OperationSnagTransitionAction;
  fieldPolicy: typeof OPERATION_SNAG_FIELD_POLICY;
  record: OperationSnagRecord;
  target: OperationSnagRecordTarget;
};
export type OperationSnagSource =
  | OperationSnagCreationSource
  | OperationSnagAssignmentSource
  | OperationSnagTransitionSource;
/** Raw saves preserve this nullable review verbatim. Only explicit review replaces it. */
export type OperationSnagReview =
  | OperationSnagCreationSource
  | OperationSnagAssignmentReview
  | OperationSnagTransitionSource;
export type OperationSnagContext = OperationSnagScope & {
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  fieldPolicy: typeof OPERATION_SNAG_FIELD_POLICY;
  creation: OperationSnagCreationBase | null;
  assignmentContext: string | null;
  records: OperationSnagRecordEntry[];
  choices: OperationSnagChoices;
  reason: string | null;
};
export type OperationSnagCommand =
  | {
      operation: 'snag_create';
      projectId: string;
      target: OperationSnagCreateTarget;
      values: OperationSnagCreateForm;
    }
  | {
      operation: 'snag_assign';
      projectId: string;
      target: OperationSnagAssignTarget;
      values: OperationSnagAssignForm;
    }
  | {
      operation: OperationSnagTransitionAction;
      projectId: string;
      target: OperationSnagRecordTarget;
      values: OperationSnagTransitionForm;
    };
export type OperationSnagReceipt = OperationSnagCommand & {
  ok: true;
  submissionId: string;
  result: {
    entity: 'project_snags';
    id: string;
    version: number;
    status: OperationSnagStatus;
    record: OperationSnagRecord;
    postHandoverCommitment: OperationSnagPostHandoverCommitment | null;
    postHandoverWitness: OperationSnagPostHandoverWitness | null;
  };
};
