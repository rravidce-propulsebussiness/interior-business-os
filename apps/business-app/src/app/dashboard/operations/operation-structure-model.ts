import { z } from 'zod';
import { operationPlanSnapshotSchema } from './operation-plan-schema';
import { OPERATION_PLAN_STATUSES } from './operation-plan-types';
import {
  operationStructureCanonicalInput,
  operationStructureCommandSchema,
  operationStructureOriginalSchema,
  operationStructureTargetSchema,
} from './operation-structure-command';
import { operationStructureEffectiveOptional } from './operation-structure-form';
import {
  OPERATION_STRUCTURE_ACTIONS,
  OPERATION_STRUCTURE_ENTITIES,
  OPERATION_STRUCTURE_MAX_CHOICES,
  OPERATION_STRUCTURE_MAX_CONTEXT_BYTES,
  OPERATION_STRUCTURE_MAX_SOURCES,
  type OperationStructureAction,
  type OperationStructureChoices,
  type OperationStructureCommand,
  type OperationStructureContext,
  type OperationStructureForm,
  type OperationStructureIdentity,
  type OperationStructureReceipt,
  type OperationStructureSource,
  type OperationStructureTarget,
} from './operation-structure-types';

const uuid = z.uuid().refine((value) => value === value.toLowerCase());
const version = z.number().int().positive().max(2147483647);
const label = z.string().min(1).max(400);
const unique = <T>(items: readonly T[], key: (item: T) => string) =>
  new Set(items.map(key)).size === items.length;
export const operationStructureActionSchema = z.enum(
  OPERATION_STRUCTURE_ACTIONS,
);
export const operationStructureEntitySchema = z.enum(
  OPERATION_STRUCTURE_ENTITIES,
);
export type OperationStructureRawForm = OperationStructureForm;
export type OperationStructureWorkspaceProps = OperationStructureContext & {
  organizationId: string;
  projectId: string;
};
export function operationStructureEntity(operation: OperationStructureAction) {
  return operation === 'save_work_packages'
    ? 'work_packages'
    : operation === 'save_project_milestones'
      ? 'project_milestones'
      : 'project_tasks';
}
export const operationStructureIdentitySchema = z
  .object({
    operation: operationStructureActionSchema,
    projectId: uuid,
    planId: uuid,
    mode: z.enum(['creation', 'record']),
    recordId: uuid,
  })
  .strict()
  .refine((id) => id.mode === 'record' || id.operation.startsWith('save_'));
export function operationStructureKey(identity: OperationStructureIdentity) {
  return [
    identity.operation,
    identity.projectId,
    identity.planId,
    identity.mode,
    identity.recordId,
  ].join(':');
}
export function operationStructureTargetBelongs(
  identity: OperationStructureIdentity,
  target: OperationStructureTarget,
) {
  return (
    operationStructureIdentitySchema.safeParse({
      operation: identity.operation,
      projectId: identity.projectId,
      planId: identity.planId,
      mode: identity.mode,
      recordId: identity.recordId,
    }).success &&
    operationStructureTargetSchema.safeParse(target).success &&
    target.planId === identity.planId &&
    (identity.mode === 'creation'
      ? target.recordId === null && target.recordVersion === 0
      : target.recordId === identity.recordId)
  );
}
export function operationStructureStable(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(operationStructureStable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([key, item]) =>
            JSON.stringify(key) + ':' + operationStructureStable(item),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function sameOperationStructureTarget(
  a: OperationStructureTarget,
  b: OperationStructureTarget,
) {
  return (
    operationStructureTargetSchema.safeParse(a).success &&
    operationStructureTargetSchema.safeParse(b).success &&
    operationStructureStable(a) === operationStructureStable(b)
  );
}
export function sameOperationStructureForm(
  a: OperationStructureForm | null,
  b: OperationStructureForm | null,
) {
  return operationStructureStable(a) === operationStructureStable(b);
}
export const operationStructureFieldPolicySchema = z
  .object({
    blankOptionalBehavior: z.literal('keep_existing'),
    blankCreationOptionalBehavior: z.literal('use_default'),
    canClearReferences: z.literal(false),
    canClearDates: z.literal(false),
  })
  .strict();
// These are the same complete physical row schemas already used in plan review.
const physical = operationPlanSnapshotSchema.in.shape;
export const operationStructureWorkRecordSchema =
  physical.work_packages.element;
export const operationStructureMilestoneRecordSchema =
  physical.milestones.element;
export const operationStructureTaskRecordSchema = physical.tasks.element;
export const operationStructureDependencyRecordSchema =
  physical.dependencies.element;
export const operationStructureOriginalSourceSchema = z.discriminatedUnion(
  'entity',
  [
    z
      .object({
        entity: z.literal('work_packages'),
        record: operationStructureWorkRecordSchema.nullable(),
        fieldPolicy: operationStructureFieldPolicySchema,
      })
      .strict(),
    z
      .object({
        entity: z.literal('project_milestones'),
        record: operationStructureMilestoneRecordSchema.nullable(),
        fieldPolicy: operationStructureFieldPolicySchema,
      })
      .strict(),
    z
      .object({
        entity: z.literal('project_tasks'),
        record: operationStructureTaskRecordSchema.nullable(),
        fieldPolicy: operationStructureFieldPolicySchema,
      })
      .strict(),
  ],
);
export type OperationStructureOriginalSource = z.infer<
  typeof operationStructureOriginalSourceSchema
>;
export function operationStructureOriginalSource(
  source: OperationStructureSource | OperationStructureOriginalSource,
): OperationStructureOriginalSource {
  return operationStructureOriginalSourceSchema.parse({
    entity: source.entity,
    record: source.record,
    fieldPolicy: source.fieldPolicy,
  });
}
export function sameOperationStructureOriginalSource(
  a: OperationStructureOriginalSource,
  b: OperationStructureOriginalSource,
) {
  return operationStructureStable(a) === operationStructureStable(b);
}
export function operationStructureOriginalSourceBelongs(
  source: OperationStructureOriginalSource,
  target: OperationStructureTarget,
  projectId: string,
  operation: OperationStructureAction,
) {
  return (
    source.entity === operationStructureEntity(operation) &&
    (source.record === null
      ? target.recordId === null &&
        target.recordVersion === 0 &&
        operation.startsWith('save_')
      : source.record.id === target.recordId &&
        source.record.version === target.recordVersion &&
        source.record.plan_id === target.planId &&
        source.record.project_id === projectId)
  );
}
const reference = z.object({ id: uuid, eligible: z.boolean() });
export const operationStructureKeptReferenceSchema = z.discriminatedUnion(
  'field',
  [
    reference
      .extend({
        field: z.enum([
          'area_id',
          'owner_id',
          'assigned_to',
          'work_package_id',
          'milestone_id',
        ]),
      })
      .strict(),
    reference
      .extend({
        field: z.literal('source_id'),
        sourceType: z.enum(['quotation', 'change_order']),
      })
      .strict(),
    reference
      .extend({
        field: z.literal('scope_id'),
        sourceType: z.enum(['quotation', 'change_order']),
        sourceId: uuid,
      })
      .strict(),
  ],
);
const currentBase = {
  target: operationStructureTargetSchema,
  plan: z
    .object({
      id: uuid,
      version,
      contractId: uuid,
      status: z.enum(OPERATION_PLAN_STATUSES),
    })
    .strict(),
  draftRevision: z
    .object({ id: uuid, number: version, version, status: z.literal('draft') })
    .strict()
    .nullable(),
  fieldPolicy: operationStructureFieldPolicySchema,
  keptReferences: z.array(operationStructureKeptReferenceSchema).max(7),
  actions: z.array(operationStructureActionSchema).max(5),
  blockers: z.array(z.string().min(1).max(1000)).max(30),
};
export const operationStructureSourceSchema = z
  .discriminatedUnion('entity', [
    z
      .object({
        ...currentBase,
        entity: z.literal('work_packages'),
        record: operationStructureWorkRecordSchema.nullable(),
      })
      .strict(),
    z
      .object({
        ...currentBase,
        entity: z.literal('project_milestones'),
        record: operationStructureMilestoneRecordSchema.nullable(),
      })
      .strict(),
    z
      .object({
        ...currentBase,
        entity: z.literal('project_tasks'),
        record: operationStructureTaskRecordSchema.nullable(),
      })
      .strict(),
  ])
  .refine((source) => {
    const target = source.target,
      record = source.record;
    if (
      source.plan.id !== target.planId ||
      source.plan.version !== target.planVersion ||
      (source.draftRevision
        ? source.draftRevision.id !== target.revisionId ||
          source.draftRevision.version !== target.revisionVersion
        : target.revisionId !== null || target.revisionVersion !== 0) ||
      (record
        ? record.id !== target.recordId ||
          record.version !== target.recordVersion ||
          record.plan_id !== target.planId
        : target.recordId !== null || target.recordVersion !== 0) ||
      !unique(source.actions, (action) => action) ||
      !unique(source.keptReferences, (item) => item.field) ||
      source.actions.some(
        (action) =>
          operationStructureEntity(action) !== source.entity ||
          (!record && !action.startsWith('save_')),
      ) ||
      (source.actions.length > 0 && source.draftRevision === null) ||
      (source.actions.some((action) => action.startsWith('dependency_')) &&
        ['completed', 'cancelled', 'handed_over'].includes(source.plan.status))
    )
      return false;
    return source.keptReferences.every(
      (proof) =>
        record &&
        proof.field in record &&
        (record as Record<string, unknown>)[proof.field] === proof.id &&
        (proof.field === 'source_id' || proof.field === 'scope_id'
          ? source.entity === 'work_packages' &&
            proof.sourceType === source.record?.source_type &&
            (proof.field !== 'scope_id' ||
              proof.sourceId === source.record?.source_id)
          : true),
    );
  });
const choice = z.object({ id: uuid, label, version }).strict();
const rows = <T extends z.ZodType>(
  schema: T,
  key: (value: z.infer<T>) => string,
) =>
  z
    .array(schema)
    .max(OPERATION_STRUCTURE_MAX_CHOICES)
    .refine((items) => unique(items, key))
    .nullable();
export const operationStructureChoicesSchema = z
  .object({
    areas: rows(choice, (item) => item.id),
    scopes: rows(
      z
        .object({
          id: uuid,
          label,
          contractId: uuid,
          revisionId: uuid,
          sourceType: z.enum(['quotation', 'change_order']),
          sourceId: uuid,
        })
        .strict(),
      (item) => item.id,
    ),
    commercialSources: rows(
      z
        .object({
          contractId: uuid,
          sourceType: z.enum(['quotation', 'change_order']),
          sourceId: uuid,
          label,
        })
        .strict(),
      (item) => [item.contractId, item.sourceType, item.sourceId].join(':'),
    ),
    members: rows(z.object({ id: uuid, label }).strict(), (item) => item.id),
    workPackages: rows(
      choice.extend({ planId: uuid }).strict(),
      (item) => item.id,
    ),
    milestones: rows(
      choice.extend({ planId: uuid }).strict(),
      (item) => item.id,
    ),
    tasks: rows(
      choice
        .extend({
          planId: uuid,
          status: z.enum([
            'todo',
            'in_progress',
            'blocked',
            'done',
            'cancelled',
          ]),
        })
        .strict(),
      (item) => item.id,
    ),
    dependencies: rows(
      z
        .object({
          id: uuid,
          planId: uuid,
          taskId: uuid,
          predecessorId: uuid,
          version,
        })
        .strict(),
      (item) => item.id,
    ),
  })
  .strict()
  .refine(
    (choices) =>
      choices.dependencies === null ||
      (choices.tasks !== null &&
        unique(
          choices.dependencies,
          (item) => item.taskId + ':' + item.predecessorId,
        ) &&
        choices.dependencies.every(
          (edge) =>
            edge.taskId !== edge.predecessorId &&
            choices.tasks!.some(
              (task) => task.id === edge.taskId && task.planId === edge.planId,
            ) &&
            choices.tasks!.some(
              (task) =>
                task.id === edge.predecessorId && task.planId === edge.planId,
            ),
        )),
  );
export const operationStructureEmptyChoices =
  (): OperationStructureChoices => ({
    areas: null,
    scopes: null,
    commercialSources: null,
    members: null,
    workPackages: null,
    milestones: null,
    tasks: null,
    dependencies: null,
  });
export function operationStructureSourceKey(source: OperationStructureSource) {
  return (
    source.entity +
    ':' +
    source.target.planId +
    ':' +
    (source.target.recordId ?? 'creation')
  );
}
export const operationStructureWorkspaceSchema = z
  .object({
    organizationId: uuid,
    projectId: uuid,
    entity: operationStructureEntitySchema,
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.boolean(),
        view: z.boolean(),
        executionView: z.boolean(),
        submit: z.boolean(),
      })
      .strict(),
    creations: z
      .array(operationStructureSourceSchema)
      .max(OPERATION_STRUCTURE_MAX_SOURCES),
    sources: z
      .array(operationStructureSourceSchema)
      .max(OPERATION_STRUCTURE_MAX_SOURCES),
    choices: operationStructureChoicesSchema,
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict()
  .refine((index) => {
    const all = [...index.creations, ...index.sources];
    if (
      all.length > OPERATION_STRUCTURE_MAX_SOURCES ||
      !unique(all, operationStructureSourceKey) ||
      all.some(
        (source) =>
          source.entity !== index.entity ||
          (source.record &&
            (source.record.organization_id !== index.organizationId ||
              source.record.project_id !== index.projectId)),
      ) ||
      index.creations.some((source) => source.record !== null) ||
      index.sources.some((source) => source.record === null)
    )
      return false;
    if (
      !index.access.complete ||
      !index.access.view ||
      !index.access.executionView
    )
      return (
        !index.access.submit &&
        !all.length &&
        Object.values(index.choices).every((value) => value === null)
      );
    return (
      index.access.submit === all.some((source) => source.actions.length > 0)
    );
  });
export type OperationStructureIndex = OperationStructureWorkspaceProps;
export function operationStructureIndex(
  value: unknown,
): OperationStructureIndex | null {
  try {
    if (
      new TextEncoder().encode(JSON.stringify(value)).length >
      OPERATION_STRUCTURE_MAX_CONTEXT_BYTES
    )
      return null;
    const parsed = operationStructureWorkspaceSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const normalizedSource = (source: OperationStructureSource) => ({
  ...source,
  actions: [...source.actions].sort(),
  keptReferences: [...source.keptReferences].sort((a, b) =>
    a.field.localeCompare(b.field),
  ),
});
const normalizedChoices = (choices: OperationStructureChoices) =>
  Object.fromEntries(
    Object.entries(choices).map(([key, value]) => [
      key,
      value === null
        ? null
        : [...value].sort((a, b) =>
            operationStructureStable(a).localeCompare(
              operationStructureStable(b),
            ),
          ),
    ]),
  );
export function sameOperationStructureSource(
  a: OperationStructureSource | null,
  b: OperationStructureSource | null,
) {
  return !a || !b
    ? a === b
    : operationStructureStable(normalizedSource(a)) ===
        operationStructureStable(normalizedSource(b));
}
export function sameOperationStructureChoices(
  a: OperationStructureChoices,
  b: OperationStructureChoices,
) {
  return (
    operationStructureStable(normalizedChoices(a)) ===
    operationStructureStable(normalizedChoices(b))
  );
}
export type OperationStructureSelection = OperationStructureIdentity & {
  organizationId: string;
  source: OperationStructureSource;
  choices: OperationStructureChoices;
  submit: boolean;
  scope: string;
};
export function selectOperationStructure(
  index: OperationStructureIndex | null,
  identity: OperationStructureIdentity,
): OperationStructureSelection | null {
  const parsed = operationStructureIdentitySchema.safeParse(identity);
  if (
    !parsed.success ||
    !index?.access.view ||
    !index.access.complete ||
    !index.access.executionView ||
    index.projectId !== identity.projectId ||
    index.entity !== operationStructureEntity(identity.operation)
  )
    return null;
  const source = (
    identity.mode === 'creation' ? index.creations : index.sources
  ).find((item) => operationStructureTargetBelongs(identity, item.target));
  if (!source) return null;
  return {
    ...parsed.data,
    organizationId: index.organizationId,
    source: structuredClone(source),
    choices: structuredClone(index.choices),
    submit: index.access.submit && source.actions.includes(identity.operation),
    scope: operationStructureStable([
      index.organizationId,
      index.projectId,
      index.entity,
      index.access,
      parsed.data,
      normalizedSource(source),
      normalizedChoices(index.choices),
    ]),
  };
}

/** Validate effective current values; never rewrite the retained command. */
export function validateOperationStructureSubmission(
  original: unknown,
  current?: OperationStructureSource,
  inventory?: OperationStructureChoices,
): OperationStructureCommand {
  const command = operationStructureCommandSchema.parse(original);
  if (!current) return command;
  const source = operationStructureSourceSchema.parse(current);
  const choices = operationStructureChoicesSchema.parse(inventory);
  if (
    !sameOperationStructureTarget(command.target, source.target) ||
    !source.actions.includes(command.operation) ||
    !operationStructureOriginalSourceBelongs(
      operationStructureOriginalSource(source),
      command.target,
      command.projectId,
      command.operation,
    )
  )
    throw Error(
      'Review the exact current source before submitting this structure change.',
    );
  const saved = source.record as Record<string, unknown> | null;
  const canonicalId = (value: string) =>
    value ? z.uuid().parse(value).toLowerCase() : '';
  const effective = (field: string) => {
    const value = (command.values as Record<string, string>)[field] ?? '';
    return operationStructureEffectiveOptional(
      value,
      typeof saved?.[field] === 'string' || typeof saved?.[field] === 'number'
        ? (saved[field] as string | number)
        : null,
    );
  };
  const referenceAllowed = (
    field: string,
    available: readonly { id: string }[] | null,
  ) => {
    const id = canonicalId(effective(field));
    if (!id) return;
    const proof = source.keptReferences.find(
      (item) => item.field === field && item.id === id && saved?.[field] === id,
    );
    if (proof?.eligible) return;
    if (proof?.eligible === false || !available?.some((item) => item.id === id))
      throw Error(
        'Review an eligible current ' +
          field.replaceAll('_', ' ') +
          ' before submitting.',
      );
  };
  if ('planned_start' in command.values) {
    const start = effective('planned_start'),
      end = effective('planned_end');
    if (start && end && start > end)
      throw Error(
        'The effective planned end cannot precede the planned start. A blank date keeps its saved value.',
      );
  }
  if ('area_id' in command.values) referenceAllowed('area_id', choices.areas);
  if (command.operation === 'save_project_milestones')
    referenceAllowed('owner_id', choices.members);
  if (command.operation === 'save_project_tasks') {
    referenceAllowed('assigned_to', choices.members);
    referenceAllowed(
      'work_package_id',
      choices.workPackages?.filter(
        (item) => item.planId === command.target.planId,
      ) ?? null,
    );
    referenceAllowed(
      'milestone_id',
      choices.milestones?.filter(
        (item) => item.planId === command.target.planId,
      ) ?? null,
    );
  }
  if (command.operation === 'save_work_packages') {
    const scopeId = canonicalId(effective('scope_id'));
    const sourceId = canonicalId(effective('source_id'));
    const sourceType = command.values.source_type;
    if (scopeId) {
      const visible = choices.scopes?.find(
        (item) =>
          item.id === scopeId && item.contractId === source.plan.contractId,
      );
      const kept = source.keptReferences.find(
        (item) =>
          item.field === 'scope_id' &&
          item.eligible &&
          item.id === scopeId &&
          saved?.scope_id === scopeId &&
          item.sourceType === saved.source_type &&
          item.sourceId === saved.source_id,
      );
      if (!visible && !kept)
        throw Error(
          'Review the current estimate scope and its commercial source.',
        );
    } else if (sourceType === 'manual') {
      if (sourceId)
        throw Error(
          'A manual work package cannot retain a commercial source reference.',
        );
    } else {
      const visible = choices.commercialSources?.some(
        (item) =>
          item.contractId === source.plan.contractId &&
          item.sourceId === sourceId &&
          item.sourceType === sourceType,
      );
      const kept = source.keptReferences.some(
        (item) =>
          item.field === 'source_id' &&
          item.eligible &&
          item.id === sourceId &&
          saved?.source_id === sourceId &&
          item.sourceType === sourceType &&
          saved.source_type === sourceType,
      );
      if (!sourceId || (!visible && !kept))
        throw Error('Review an eligible commercial source for this plan.');
    }
  }
  if ('predecessor_id' in command.values) {
    const predecessor = canonicalId(command.values.predecessor_id);
    if (
      ['completed', 'cancelled', 'handed_over'].includes(source.plan.status) ||
      choices.tasks === null ||
      choices.dependencies === null ||
      !choices.tasks.some(
        (item) =>
          item.planId === source.target.planId && item.id === predecessor,
      ) ||
      predecessor === source.target.recordId
    )
      throw Error('Review an eligible predecessor in the current open plan.');
    if (command.operation === 'dependency_add') {
      const pending = [predecessor],
        seen = new Set<string>();
      while (pending.length) {
        const id = pending.pop()!;
        if (id === source.target.recordId)
          throw Error(
            'The requested predecessor would create a dependency cycle.',
          );
        if (seen.has(id)) continue;
        seen.add(id);
        pending.push(
          ...choices.dependencies
            .filter(
              (edge) =>
                edge.planId === source.target.planId && edge.taskId === id,
            )
            .map((edge) => edge.predecessorId),
        );
      }
    }
  }
  return command;
}
export function operationStructureCommand(
  operation: OperationStructureAction,
  projectId: string,
  target: OperationStructureTarget,
  values: OperationStructureForm,
  source?: OperationStructureSource,
  choices?: OperationStructureChoices,
): OperationStructureCommand | null {
  try {
    return validateOperationStructureSubmission(
      { operation, projectId, target, values },
      source,
      choices,
    );
  } catch {
    return null;
  }
}
export function parseOperationStructureRaw(
  operation: OperationStructureAction,
  projectId: string,
  target: OperationStructureTarget,
  values: unknown,
): OperationStructureForm {
  return operationStructureOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  }).values;
}
const result = z
  .object({
    id: uuid,
    entity: operationStructureEntitySchema,
    version,
    planId: uuid,
    planVersion: version,
    revisionId: uuid,
    revisionVersion: version,
    record: z.union([
      operationStructureWorkRecordSchema,
      operationStructureMilestoneRecordSchema,
      operationStructureTaskRecordSchema,
    ]),
    dependency: z
      .object({
        predecessorId: uuid,
        present: z.boolean(),
        record: operationStructureDependencyRecordSchema.nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export const operationStructureReceiptSchema = z
  .object({
    ok: z.literal(true),
    submissionId: uuid,
    operation: operationStructureActionSchema,
    projectId: uuid,
    target: operationStructureTargetSchema,
    values: z.unknown(),
    result,
  })
  .strict()
  .transform((receipt, context) => {
    const command = operationStructureCommandSchema.safeParse({
      operation: receipt.operation,
      projectId: receipt.projectId,
      target: receipt.target,
      values: receipt.values,
    });
    const r = receipt.result,
      target = receipt.target;
    const recordSchema =
      r.entity === 'work_packages'
        ? operationStructureWorkRecordSchema
        : r.entity === 'project_milestones'
          ? operationStructureMilestoneRecordSchema
          : operationStructureTaskRecordSchema;
    const dependency =
      command.success && 'predecessor_id' in command.data.values
        ? command.data.values.predecessor_id.toLowerCase()
        : null;
    if (
      !command.success ||
      !recordSchema.safeParse(r.record).success ||
      r.entity !== operationStructureEntity(receipt.operation) ||
      r.record.id !== r.id ||
      r.record.version !== r.version ||
      r.record.plan_id !== target.planId ||
      r.record.project_id !== receipt.projectId ||
      r.planId !== target.planId ||
      r.planVersion !== target.planVersion ||
      r.revisionId !== target.revisionId ||
      r.revisionVersion !== target.revisionVersion ||
      r.version !== target.recordVersion + 1 ||
      (target.recordId !== null && r.id !== target.recordId) ||
      (dependency === null
        ? r.dependency !== null
        : !r.dependency ||
          r.dependency.predecessorId !== dependency ||
          (receipt.operation === 'dependency_add'
            ? !r.dependency.present ||
              !r.dependency.record ||
              r.dependency.record.task_id !== r.id ||
              r.dependency.record.predecessor_id !== dependency ||
              r.dependency.record.organization_id !==
                r.record.organization_id ||
              r.dependency.record.project_id !== receipt.projectId
            : r.dependency.present || r.dependency.record !== null))
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'The exact structure result and original version effects could not be confirmed.',
      });
      return z.NEVER;
    }
    return {
      ...receipt,
      values: command.data.values,
    } as OperationStructureReceipt;
  });
/** Validate every observable row effect using the public original record.
 * Scope normalization remains bound by the exact native/server receipt without
 * disclosing captured commercial choices to the original reader. */
export function operationStructureReceiptSourceMatches(
  receipt: OperationStructureReceipt,
  source: OperationStructureOriginalSource,
) {
  if (
    !operationStructureOriginalSourceBelongs(
      source,
      receipt.target,
      receipt.projectId,
      receipt.operation,
    )
  )
    return false;
  const actual = receipt.result.record as Record<string, unknown>;
  const previous = source.record as Record<string, unknown> | null;
  if (receipt.operation.startsWith('dependency_'))
    return (
      !!previous &&
      Object.entries(previous).every(
        ([key, value]) =>
          key === 'version' ||
          key === 'updated_at' ||
          operationStructureStable(value) ===
            operationStructureStable(actual[key]),
      )
    );
  const input = operationStructureCanonicalInput({
    operation: receipt.operation,
    projectId: receipt.projectId,
    target: receipt.target,
    values: receipt.values,
  } as OperationStructureCommand);
  const defaults: Record<string, unknown> =
    source.entity === 'work_packages'
      ? { area_id: null, scope_id: null, source_id: null, notes: '' }
      : source.entity === 'project_milestones'
        ? {
            description: '',
            sequence: 0,
            owner_id: null,
            status: 'not_started',
            completion_percentage: '0',
            planned_start: null,
            planned_end: null,
            actual_start: null,
            actual_end: null,
            notes: '',
          }
        : {
            area_id: null,
            work_package_id: null,
            milestone_id: null,
            description: '',
            assigned_to: null,
            status: 'todo',
            completion_percentage: '0',
            block_reason: '',
            blocked_at: null,
            blocked_by: null,
            planned_start: null,
            planned_end: null,
            actual_start: null,
            actual_end: null,
            notes: '',
          };
  const expected: Record<string, unknown> = {
    ...(previous ?? defaults),
    ...input,
  };
  const scope = expected.scope_id;
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'id' || key === 'version' || key === 'updated_at') continue;
    if (scope && (key === 'source_type' || key === 'source_id')) continue;
    const normalized =
      typeof value === 'string' &&
      (key.endsWith('_id') || key === 'assigned_to') &&
      z.uuid().safeParse(value).success
        ? value.toLowerCase()
        : value;
    if (
      operationStructureStable(normalized) !==
      operationStructureStable(actual[key])
    )
      return false;
  }
  return (
    !scope ||
    ((actual.source_type === 'quotation' ||
      actual.source_type === 'change_order') &&
      uuid.safeParse(actual.source_id).success)
  );
}
export function operationStructureReceiptMatches(
  value: unknown,
  command: OperationStructureCommand,
  submissionId: string,
  source?: OperationStructureOriginalSource,
): value is OperationStructureReceipt {
  const parsed = operationStructureReceiptSchema.safeParse(value);
  return (
    parsed.success &&
    parsed.data.submissionId === submissionId &&
    operationStructureStable({
      operation: parsed.data.operation,
      projectId: parsed.data.projectId,
      target: parsed.data.target,
      values: parsed.data.values,
    }) === operationStructureStable(command) &&
    (!source || operationStructureReceiptSourceMatches(parsed.data, source))
  );
}
export function operationStructureTitle(action: OperationStructureAction) {
  return (
    {
      save_work_packages: 'Save work package',
      save_project_milestones: 'Save milestone',
      save_project_tasks: 'Save task',
      dependency_add: 'Add predecessor',
      dependency_remove: 'Remove predecessor',
    } as const
  )[action];
}
export function operationStructurePhase(status: string) {
  return status === 'done'
    ? 'Original structure change acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for original confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent structure preparation';
}
