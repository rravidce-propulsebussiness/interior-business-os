/** Formal inspections keep their canonical inspection writer and frozen checklist. */
export const OPERATION_INSPECTION_ACTIONS = [
  'inspection_create',
  'inspection_save',
  'inspection_approve',
] as const;
export type OperationInspectionAction =
  (typeof OPERATION_INSPECTION_ACTIONS)[number];
export const OPERATION_INSPECTION_RESULTS = [
  'not_checked',
  'pass',
  'fail',
  'na',
] as const;
export type OperationInspectionResultValue =
  (typeof OPERATION_INSPECTION_RESULTS)[number];
export const OPERATION_INSPECTION_DECISIONS = [
  'passed',
  'failed',
  'requires_rework',
] as const;
export type OperationInspectionDecision =
  (typeof OPERATION_INSPECTION_DECISIONS)[number];
export type OperationInspectionStatus =
  'draft' | 'in_progress' | OperationInspectionDecision;

export const OPERATION_INSPECTION_MAX_ITEMS = 100;
export const OPERATION_INSPECTION_MAX_RECORDS = 500;
export const OPERATION_INSPECTION_MAX_CHOICES = 500;
export const OPERATION_INSPECTION_MAX_CONTEXT_BYTES = 1048576;
export const OPERATION_INSPECTION_MAX_ORIGINAL_BYTES = 131072;
export const OPERATION_INSPECTION_MAX_RETAINED_BYTES = 2097152;
export const OPERATION_INSPECTION_MAX_INDEX_BYTES = 2097152;
export const OPERATION_INSPECTION_MAX_INDEX_ENTRIES = 4001;
export const OPERATION_INSPECTION_MAX_CANONICAL_BYTES = 100000;
export const OPERATION_INSPECTION_MAX_VERSION = 2147483646;
export const OPERATION_INSPECTION_RAW_SHORT = 128;
export const OPERATION_INSPECTION_RAW_TEXT = 32768;
export const OPERATION_INSPECTION_DOCUMENT_DOMAIN =
  'operation-inspection-document-v1\n';
export const OPERATION_INSPECTION_FIELD_POLICY = {
  blankCreateNotes: 'empty',
  blankSavedNotes: 'keep_existing',
  blankCreateDate: 'server_current_date',
  blankChecklistNote: 'empty',
  canClearSavedNotes: false,
  canEditSavedDate: false,
  canEditSavedReferences: false,
} as const;

export type OperationInspectionScope = {
  organizationId: string;
  projectId: string;
  actorId: string;
};
export type OperationInspectionIdentity =
  | {
      operation: 'inspection_create';
      projectId: string;
      mode: 'creation';
      /** Independent local preparation UUID; never a canonical inspection ID. */
      recordId: string;
    }
  | {
      operation: 'inspection_save' | 'inspection_approve';
      projectId: string;
      mode: 'record';
      recordId: string;
    };

export type OperationInspectionVersionedKind =
  'template' | 'predecessor' | 'area' | 'package';
export type OperationInspectionVersionedProof<
  K extends OperationInspectionVersionedKind,
> = { kind: K; id: string; version: number; context: string };
export type OperationInspectionInspectorProof = {
  kind: 'inspector';
  id: string;
  /** Profiles and memberships do not have a canonical version column. */
  version: null;
  context: string;
};
export type OperationInspectionSelection = {
  template: OperationInspectionVersionedProof<'template'>;
  predecessor: OperationInspectionVersionedProof<'predecessor'> | null;
  area: OperationInspectionVersionedProof<'area'> | null;
  package: OperationInspectionVersionedProof<'package'> | null;
  inspector: OperationInspectionInspectorProof;
};
export type OperationInspectionCreateTarget = {
  inspectionId: null;
  version: 0;
  context: string;
  selection: OperationInspectionSelection;
};
export type OperationInspectionRecordTarget = {
  inspectionId: string;
  version: number;
  context: string;
  selection: null;
};
export type OperationInspectionTarget =
  OperationInspectionCreateTarget | OperationInspectionRecordTarget;

/** Raw preparation is intentionally distinct from a complete queued target. */
export type OperationInspectionCreateForm = {
  project_id: string;
  template_id: string;
  predecessor_id: string;
  area_id: string;
  work_package_id: string;
  inspector_id: string;
  inspection_date: string;
  notes: string;
};
export type OperationInspectionRawResult = {
  key: string;
  result: string;
  note: string;
};
export type OperationInspectionSaveForm = {
  results: OperationInspectionRawResult[];
  notes: string;
};
export type OperationInspectionApproveForm = OperationInspectionSaveForm & {
  status: string;
};
export type OperationInspectionForm =
  | OperationInspectionCreateForm
  | OperationInspectionSaveForm
  | OperationInspectionApproveForm;
export type OperationInspectionCommand =
  | {
      operation: 'inspection_create';
      projectId: string;
      target: OperationInspectionCreateTarget;
      values: OperationInspectionCreateForm;
    }
  | {
      operation: 'inspection_save';
      projectId: string;
      target: OperationInspectionRecordTarget;
      values: OperationInspectionSaveForm;
    }
  | {
      operation: 'inspection_approve';
      projectId: string;
      target: OperationInspectionRecordTarget;
      values: OperationInspectionApproveForm;
    };

export type OperationInspectionChecklistDefinition = {
  key: string;
  label: string;
  required: boolean;
};
export type OperationInspectionChecklistItem =
  OperationInspectionChecklistDefinition & {
    result: OperationInspectionResultValue;
    note: string;
  };
/** Exactly to_jsonb(inspection_templates) minus organization_id and created_by. */
export type OperationInspectionTemplateSnapshot = {
  id: string;
  name: string;
  kind: string;
  is_final: boolean;
  mandatory: boolean;
  active: boolean;
  checklist: OperationInspectionChecklistDefinition[];
  version: number;
  created_at: string;
  updated_at: string;
};
export type OperationInspectionJson =
  | null
  | boolean
  | number
  | string
  | OperationInspectionJson[]
  | { [key: string]: OperationInspectionJson };
export type OperationInspectionDocumentHeader = {
  business: {
    name: string;
    legal_name: string;
    address: OperationInspectionJson;
    phone: string;
    email: string;
    tax_identifier: string;
    logo_data_uri: string | null;
  };
  project: {
    name: string;
    code: string;
    site_address: OperationInspectionJson;
  };
};
export type OperationInspectionDocumentInputs = {
  header: OperationInspectionDocumentHeader;
  area: string | null;
  inspector: string | null;
};
export type OperationInspectionDocument = OperationInspectionDocumentHeader & {
  kind: 'inspection';
  number: string;
  date: string;
  type: string;
  area: string | null;
  inspector: string | null;
  checklist: OperationInspectionChecklistItem[];
  result: OperationInspectionDecision;
  notes: string;
};
export type OperationInspectionRecord = {
  id: string;
  organization_id: string;
  project_id: string;
  template_id: string;
  area_id: string | null;
  work_package_id: string | null;
  predecessor_id: string | null;
  number: string;
  inspector_id: string;
  status: OperationInspectionStatus;
  inspection_date: string;
  is_final: boolean;
  mandatory: boolean;
  template_snapshot: OperationInspectionTemplateSnapshot;
  checklist: OperationInspectionChecklistItem[];
  notes: string;
  approved_at: string | null;
  approved_by: string | null;
  document_snapshot: OperationInspectionDocument | null;
  version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type Fragment<P, B> = {
  baseContext: string;
  proof: P;
  eligible: true;
  body: B;
};
export type OperationInspectionTemplateFragment = Fragment<
  OperationInspectionVersionedProof<'template'>,
  { snapshot: OperationInspectionTemplateSnapshot }
>;
export type OperationInspectionPredecessorFragment = Fragment<
  OperationInspectionVersionedProof<'predecessor'>,
  {
    number: string;
    status: 'failed' | 'requires_rework';
    templateId: string;
    templateSnapshot: OperationInspectionTemplateSnapshot;
    isFinal: boolean;
    mandatory: boolean;
    leaf: true;
  }
>;
export type OperationInspectionAreaFragment = Fragment<
  OperationInspectionVersionedProof<'area'>,
  { name: string }
>;
export type OperationInspectionPackageFragment = Fragment<
  OperationInspectionVersionedProof<'package'>,
  { name: string }
>;
export type OperationInspectionInspectorFragment = Fragment<
  OperationInspectionInspectorProof,
  { label: string }
>;
export type OperationInspectionFragments = {
  template: OperationInspectionTemplateFragment;
  predecessor: OperationInspectionPredecessorFragment | null;
  area: OperationInspectionAreaFragment | null;
  package: OperationInspectionPackageFragment | null;
  inspector: OperationInspectionInspectorFragment;
};
export type OperationInspectionChoices = {
  templates: OperationInspectionTemplateFragment[] | null;
  predecessors: OperationInspectionPredecessorFragment[] | null;
  areas: OperationInspectionAreaFragment[] | null;
  packages: OperationInspectionPackageFragment[] | null;
  inspectors: OperationInspectionInspectorFragment[] | null;
};
/** Native storage metadata is not a server authorization token or a fragment body. */
export type OperationInspectionChoiceMetadata<P> = {
  baseContext: string;
  proof: P;
  eligible: true;
  label: string;
  fragmentHash: string;
  fragmentBytes: number;
};
export type OperationInspectionChoiceIndex = {
  templates:
    | OperationInspectionChoiceMetadata<
        OperationInspectionVersionedProof<'template'>
      >[]
    | null;
  predecessors:
    | OperationInspectionChoiceMetadata<
        OperationInspectionVersionedProof<'predecessor'>
      >[]
    | null;
  areas:
    | OperationInspectionChoiceMetadata<
        OperationInspectionVersionedProof<'area'>
      >[]
    | null;
  packages:
    | OperationInspectionChoiceMetadata<
        OperationInspectionVersionedProof<'package'>
      >[]
    | null;
  inspectors:
    | OperationInspectionChoiceMetadata<OperationInspectionInspectorProof>[]
    | null;
};
export type OperationInspectionCreationBase = {
  context: string;
  canCreate: boolean;
  blockers: string[];
};
export type OperationInspectionDocumentCommitment = {
  version: 1;
  sha256: string;
};
export type OperationInspectionSaveAuthority = {
  operation: 'inspection_save';
  target: OperationInspectionRecordTarget;
};
export type OperationInspectionApproveAuthority = {
  operation: 'inspection_approve';
  target: OperationInspectionRecordTarget;
  documentCommitment: OperationInspectionDocumentCommitment;
};
export type OperationInspectionRecordEntry = {
  record: OperationInspectionRecord;
  save: OperationInspectionSaveAuthority | null;
  approve: OperationInspectionApproveAuthority | null;
  blockers: string[];
};
/** Source bodies are composed only from one verified owner/project generation. */
export type OperationInspectionSource = OperationInspectionScope & {
  fieldPolicy: typeof OPERATION_INSPECTION_FIELD_POLICY;
} & (
    | {
        operation: 'inspection_create';
        target: OperationInspectionCreateTarget;
        base: OperationInspectionCreationBase;
        fragments: OperationInspectionFragments;
      }
    | {
        operation: 'inspection_save';
        target: OperationInspectionRecordTarget;
        record: OperationInspectionRecord;
        documentCommitment: null;
      }
    | {
        operation: 'inspection_approve';
        target: OperationInspectionRecordTarget;
        record: OperationInspectionRecord;
        documentCommitment: OperationInspectionDocumentCommitment;
      }
  );
export type OperationInspectionCreationReview = OperationInspectionScope & {
  operation: 'inspection_create';
  fieldPolicy: typeof OPERATION_INSPECTION_FIELD_POLICY;
  base: OperationInspectionCreationBase;
  /** Missing or unfinished selections never prevent a durable raw draft save. */
  fragments: {
    template: OperationInspectionTemplateFragment | null;
    predecessor: OperationInspectionPredecessorFragment | null;
    area: OperationInspectionAreaFragment | null;
    package: OperationInspectionPackageFragment | null;
    inspector: OperationInspectionInspectorFragment | null;
  };
};
export type OperationInspectionReview =
  | OperationInspectionCreationReview
  | Exclude<OperationInspectionSource, { operation: 'inspection_create' }>;
export type OperationInspectionContext = OperationInspectionScope & {
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    submit: boolean;
  };
  fieldPolicy: typeof OPERATION_INSPECTION_FIELD_POLICY;
  creation: OperationInspectionCreationBase | null;
  records: OperationInspectionRecordEntry[];
  choices: OperationInspectionChoices;
  reason: string | null;
};

/** Revealed only after approval, through the normal inspection-read boundary. */
export type OperationInspectionDocumentWitness = {
  nonce: string;
  inputsText: string;
};
export type OperationInspectionReceipt = OperationInspectionCommand & {
  ok: true;
  submissionId: string;
  result: {
    entity: 'project_inspections';
    id: string;
    version: number;
    status: OperationInspectionStatus;
    record: OperationInspectionRecord;
    documentCommitment: OperationInspectionDocumentCommitment | null;
    documentWitness: OperationInspectionDocumentWitness | null;
  };
};
