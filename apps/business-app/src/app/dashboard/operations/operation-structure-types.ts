import type { Database } from '@business-os/database';

/** Existing physical schedule configuration and dependency writers. */
export const OPERATION_STRUCTURE_ACTIONS = [
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
  'dependency_add',
  'dependency_remove',
] as const;
export type OperationStructureAction =
  (typeof OPERATION_STRUCTURE_ACTIONS)[number];
export const OPERATION_STRUCTURE_ENTITIES = [
  'work_packages',
  'project_milestones',
  'project_tasks',
] as const;
export type OperationStructureEntity =
  (typeof OPERATION_STRUCTURE_ENTITIES)[number];
export const OPERATION_STRUCTURE_MAX_SOURCES = 500;
export const OPERATION_STRUCTURE_MAX_CHOICES = 500;
export const OPERATION_STRUCTURE_MAX_CONTEXT_BYTES = 1048576;
export const OPERATION_STRUCTURE_MAX_ORIGINAL_BYTES = 131072;
export const OPERATION_STRUCTURE_MAX_VERSION = 2147483646;
export const OPERATION_STRUCTURE_FIELD_POLICY = {
  blankOptionalBehavior: 'keep_existing',
  blankCreationOptionalBehavior: 'use_default',
  canClearReferences: false,
  canClearDates: false,
} as const;

type Tables = Database['public']['Tables'];
export type OperationStructurePlan = {
  id: string;
  version: number;
  contractId: string;
  status: string;
};
export type OperationStructureWork = Tables['work_packages']['Row'];
export type OperationStructureMilestone = Tables['project_milestones']['Row'];
export type OperationStructureTask = Tables['project_tasks']['Row'];
export type OperationStructureDependency = Tables['task_dependencies']['Row'];
export type OperationStructureRecord =
  OperationStructureWork | OperationStructureMilestone | OperationStructureTask;
export type OperationStructureDraftRevision = {
  id: string;
  number: number;
  version: number;
  status: 'draft';
};
export type OperationStructureTarget = {
  planId: string;
  planVersion: number;
  revisionId: string | null;
  revisionVersion: number;
  recordId: string | null;
  recordVersion: number;
  context: string;
};
/** Retained editor identity is separate from the original canonical target.
 * A creation has its own local UUID and a null canonical recordId. */
export type OperationStructureIdentity = {
  operation: OperationStructureAction;
  projectId: string;
  planId: string;
  recordId: string;
  mode: 'creation' | 'record';
};
export type OperationStructureWorkForm = {
  project_id: string;
  plan_id: string;
  area_id: string;
  scope_id: string;
  name: string;
  source_type: string;
  source_id: string;
  scope_state: string;
  weight: string;
  notes: string;
};
export type OperationStructureMilestoneForm = {
  project_id: string;
  plan_id: string;
  name: string;
  description: string;
  sequence: string;
  owner_id: string;
  planned_start: string;
  planned_end: string;
  notes: string;
};
export type OperationStructureTaskForm = {
  project_id: string;
  plan_id: string;
  area_id: string;
  work_package_id: string;
  milestone_id: string;
  title: string;
  description: string;
  assigned_to: string;
  priority: string;
  weight: string;
  planned_start: string;
  planned_end: string;
  notes: string;
};
export type OperationStructureDependencyForm = { predecessor_id: string };
export type OperationStructureForm =
  | OperationStructureWorkForm
  | OperationStructureMilestoneForm
  | OperationStructureTaskForm
  | OperationStructureDependencyForm;

type CommandBase = {
  projectId: string;
  target: OperationStructureTarget;
};
export type OperationStructureCommand = CommandBase &
  (
    | { operation: 'save_work_packages'; values: OperationStructureWorkForm }
    | {
        operation: 'save_project_milestones';
        values: OperationStructureMilestoneForm;
      }
    | { operation: 'save_project_tasks'; values: OperationStructureTaskForm }
    | {
        operation: 'dependency_add' | 'dependency_remove';
        values: OperationStructureDependencyForm;
      }
  );

type SourceBase = {
  target: OperationStructureTarget;
  plan: OperationStructurePlan;
  draftRevision: OperationStructureDraftRevision | null;
  fieldPolicy: typeof OPERATION_STRUCTURE_FIELD_POLICY;
  keptReferences: OperationStructureKeptReference[];
  actions: OperationStructureAction[];
  blockers: string[];
};
export type OperationStructureSource = SourceBase &
  (
    | { entity: 'work_packages'; record: OperationStructureWork | null }
    | {
        entity: 'project_milestones';
        record: OperationStructureMilestone | null;
      }
    | { entity: 'project_tasks'; record: OperationStructureTask | null }
  );
export type OperationStructureChoice = {
  id: string;
  label: string;
  version: number;
};
export type OperationStructureReferenceField =
  | 'area_id'
  | 'scope_id'
  | 'source_id'
  | 'owner_id'
  | 'assigned_to'
  | 'work_package_id'
  | 'milestone_id';
/** A narrow eligibility proof for an unchanged reference already present in the
 * independently readable record. It grants no directory or label disclosure. */
export type OperationStructureKeptReference = {
  id: string;
  eligible: boolean;
} & (
  | {
      field: Exclude<
        OperationStructureReferenceField,
        'scope_id' | 'source_id'
      >;
    }
  | {
      field: 'source_id';
      sourceType: 'quotation' | 'change_order';
    }
  | {
      field: 'scope_id';
      sourceType: 'quotation' | 'change_order';
      sourceId: string;
    }
);
export type OperationStructureScopeChoice = {
  id: string;
  label: string;
  contractId: string;
  revisionId: string;
  sourceType: 'quotation' | 'change_order';
  sourceId: string;
};
export type OperationStructureCommercialChoice = {
  contractId: string;
  sourceType: 'quotation' | 'change_order';
  sourceId: string;
  label: string;
};
/** Null is an unavailable or irrelevant category. An array, including an empty
 * array, is a complete currently authorized inventory. */
export type OperationStructureChoices = {
  areas: OperationStructureChoice[] | null;
  scopes: OperationStructureScopeChoice[] | null;
  commercialSources: OperationStructureCommercialChoice[] | null;
  members: { id: string; label: string }[] | null;
  workPackages: (OperationStructureChoice & { planId: string })[] | null;
  milestones: (OperationStructureChoice & { planId: string })[] | null;
  tasks:
    (OperationStructureChoice & { planId: string; status: string })[] | null;
  dependencies:
    | {
        id: string;
        planId: string;
        taskId: string;
        predecessorId: string;
        version: number;
      }[]
    | null;
};
export type OperationStructureContext = {
  entity: OperationStructureEntity;
  access: {
    schemaVersion: 1;
    complete: boolean;
    view: boolean;
    executionView: boolean;
    submit: boolean;
  };
  creations: OperationStructureSource[];
  sources: OperationStructureSource[];
  choices: OperationStructureChoices;
  reason: string | null;
};
export type OperationStructureResult = {
  id: string;
  entity: OperationStructureEntity;
  version: number;
  planId: string;
  planVersion: number;
  revisionId: string;
  revisionVersion: number;
  record: OperationStructureRecord;
  dependency: null | {
    predecessorId: string;
    present: boolean;
    record: OperationStructureDependency | null;
  };
};
export type OperationStructureReceipt = OperationStructureCommand & {
  ok: true;
  submissionId: string;
  result: OperationStructureResult;
};
