import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  projectStageQcEvidenceSchema,
  projectStageQcPhotoSchema,
} from './project-stage-qc-schema';
import {
  PROJECT_STAGE_FIELD_ACTIONS,
  PROJECT_STAGE_FIELD_KINDS,
  PROJECT_STAGE_FIELD_MAX_VERSION,
  PROJECT_STAGE_FIELD_MEASUREMENT_UNITS,
  PROJECT_STAGE_FIELD_STATUSES,
  type ProjectStageFieldAction,
  type ProjectStageFieldCommand,
  type ProjectStageFieldForm,
  type ProjectStageFieldKind,
  type ProjectStageFieldStatus,
  type ProjectStageFieldTarget,
} from './project-stage-field-types';

const uuid = z.uuid().regex(/^[0-9a-f-]{36}$/);
const validUnicode = (value: string) =>
  Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    return point !== 0 && !(point >= 0xd800 && point <= 0xdfff);
  });
const title = (max: number) =>
  z
    .string()
    .max(2000)
    .refine((value) => {
      const count = Array.from(value.replace(/^ +| +$/g, '')).length;
      return validUnicode(value) && count >= 3 && count <= max;
    });
export const projectStageFieldKindSchema = z.enum(PROJECT_STAGE_FIELD_KINDS);
export const projectStageFieldActionSchema = z.enum(
  PROJECT_STAGE_FIELD_ACTIONS,
);
export const projectStageFieldStatusSchema = z.enum(
  PROJECT_STAGE_FIELD_STATUSES,
);
export function projectStageFieldActionsForKind(
  kind: ProjectStageFieldKind,
): readonly ProjectStageFieldAction[] {
  return kind === 'work'
    ? [
        'start',
        'pause',
        'resume',
        'measure',
        'complete',
        'reopen',
        'assign',
        'skip',
        'add_optional',
      ]
    : kind === 'activity'
      ? ['done', 'reopen']
      : ['done', 'failed', 'reopen'];
}
export const projectStageFieldTargetSchema = z
  .object({
    stageId: uuid,
    stageTitle: title(180),
    kind: projectStageFieldKindSchema,
    index: z.number().int().min(0).max(1199),
    title: title(200),
    context: z
      .string()
      .regex(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}$/,
      ),
    version: z.number().int().min(0).max(2147483647),
    stageStatus: z.enum([
      'not_started',
      'in_progress',
      'on_hold',
      'ready_for_qc',
      'completed',
      'certified',
    ]),
    status: projectStageFieldStatusSchema,
    recordId: uuid.nullable(),
    actorId: uuid.nullable(),
    assigneeId: uuid.nullable(),
    photo: projectStageQcPhotoSchema.nullable(),
  })
  .strict()
  .refine((target) => {
    if (target.kind !== 'work' && target.index > 999) return false;
    if (target.kind === 'check')
      return (
        ['pending', 'passed', 'failed', 'recheck'].includes(target.status) &&
        target.assigneeId === null &&
        (target.recordId !== null ||
          (target.status === 'pending' &&
            target.actorId === null &&
            target.photo === null))
      );
    return (
      target.recordId === null &&
      ['pending', 'in_progress', 'on_hold', 'completed', 'skipped'].includes(
        target.status,
      )
    );
  });
export const projectStageFieldMeasurementSchema = z
  .object({
    label: retainedRawString(320),
    value: retainedRawString(128),
    unit: retainedRawString(128),
  })
  .strict();
export const projectStageFieldFormSchema = z
  .object({
    action: z.union([z.literal(''), projectStageFieldActionSchema]),
    note: retainedRawString(16000),
    measurements: z.array(projectStageFieldMeasurementSchema).max(20),
    userId: retainedRawString(128),
    crew: retainedRawString(16000),
    reason: retainedRawString(16000),
    changeOrderId: retainedRawString(128),
    title: retainedRawString(16000),
    photo: projectStageQcEvidenceSchema.nullable(),
  })
  .strict();
export function newProjectStageFieldForm(): ProjectStageFieldForm {
  return {
    action: '',
    note: '',
    measurements: [],
    userId: '',
    crew: '',
    reason: '',
    changeOrderId: '',
    title: '',
    photo: null,
  };
}
/** PostgreSQL jsonb inserts one space after each colon/comma. */
export function projectStageFieldJsonbSize(value: unknown): number {
  function spaces(item: unknown): number {
    if (Array.isArray(item))
      return (
        Math.max(0, item.length - 1) +
        item.reduce((n, child) => n + spaces(child), 0)
      );
    if (item && typeof item === 'object') {
      const values = Object.values(item);
      return (
        Math.max(0, values.length * 2 - 1) +
        values.reduce<number>((n, child) => n + spaces(child), 0)
      );
    }
    return 0;
  }
  return new TextEncoder().encode(JSON.stringify(value)).length + spaces(value);
}
/** Other raw photo choices stay retained without upload or completeness gates. */
export function projectStageFieldUsesPhoto(
  target: ProjectStageFieldTarget,
  action: ProjectStageFieldAction | '',
) {
  return target.kind === 'work'
    ? action === 'complete'
    : ['done', 'failed', 'reopen'].includes(action);
}
export function projectStageFieldExpectedStatus(
  target: ProjectStageFieldTarget,
  action: ProjectStageFieldAction,
): ProjectStageFieldStatus {
  if (!projectStageFieldActionsForKind(target.kind).includes(action))
    throw Error('Choose an action for this original field item.');
  if (target.kind === 'check')
    return action === 'done'
      ? 'passed'
      : action === 'failed'
        ? 'failed'
        : 'recheck';
  if (target.kind === 'activity')
    return action === 'done' ? 'completed' : 'pending';
  if (action === 'start' || action === 'resume') return 'in_progress';
  if (action === 'pause') return 'on_hold';
  if (action === 'complete') return 'completed';
  if (action === 'skip') return 'skipped';
  if (action === 'reopen' || action === 'add_optional') return 'pending';
  return target.status;
}

/** The raw copy is never rewritten. SQL independently derives this same
 * bounded payload before invoking the existing canonical writer. */
export function projectStageFieldPayload(
  target: ProjectStageFieldTarget,
  values: ProjectStageFieldForm,
): Record<string, unknown> {
  const input = projectStageFieldFormSchema.parse(values);
  const action = projectStageFieldActionSchema.parse(input.action);
  if (!projectStageFieldActionsForKind(target.kind).includes(action))
    throw Error('Choose a current action for this field item.');
  const strings = [
    input.note,
    input.userId,
    input.crew,
    input.reason,
    input.changeOrderId,
    input.title,
    ...input.measurements.flatMap((row) => [row.label, row.value, row.unit]),
  ];
  if (
    !strings.every(validUnicode) ||
    projectStageFieldJsonbSize(input) > 262144
  )
    throw Error(
      'The retained text cannot be sent yet. Review invalid characters or oversized raw fields.',
    );
  if (target.kind !== 'work') {
    if (Array.from(input.note).length > 2000)
      throw Error('Keep the field note within 2,000 characters.');
    if (target.kind === 'check' && action === 'done' && input.photo === null)
      throw Error(
        'Choose an actual project photograph before passing this field check.',
      );
    return { note: input.note };
  }
  const payload: Record<string, unknown> = {};
  if (
    ['start', 'pause', 'resume', 'measure', 'complete', 'reopen'].includes(
      action,
    )
  ) {
    const note = input.note.trim();
    if (Array.from(note).length > 2000)
      throw Error('Keep the work note within 2,000 characters.');
    if (note) payload.note = note;
  }
  if (action === 'measure' || action === 'complete') {
    const measurement = z
      .object({
        label: z.string().min(2).max(80),
        value: z.string().regex(/^-?\d{1,7}(\.\d{1,3})?$/),
        unit: z.enum(PROJECT_STAGE_FIELD_MEASUREMENT_UNITS),
      })
      .strict();
    const rows = input.measurements
      .filter((row) => row.value.trim() !== '')
      .map((row) =>
        measurement.parse({
          label: row.label.trim(),
          value: row.value.trim(),
          unit: row.unit,
        }),
      );
    if (action === 'measure' && rows.length === 0)
      throw Error('Enter at least one measurement.');
    if (rows.length) payload.measurements = rows;
  }
  if (action === 'complete' && input.photo === null && target.photo === null)
    throw Error('Choose an actual site photograph before completing work.');
  if (action === 'assign') {
    payload.user_id = input.userId === '' ? null : uuid.parse(input.userId);
    const crew = input.crew.trim();
    if (Array.from(crew).length > 120)
      throw Error('Keep the crew within 120 characters.');
    payload.crew = crew;
  }
  if (action === 'skip' || action === 'add_optional') {
    const reason = input.reason.trim();
    if (Array.from(reason).length < 10 || Array.from(reason).length > 1000)
      throw Error('Explain the change in 10 to 1,000 characters.');
    payload.reason = reason;
  }
  if (action === 'skip') {
    const change = input.changeOrderId.trim();
    if (change) payload.change_order_id = uuid.parse(change);
    if (target.index < 1000 && !change)
      throw Error(
        'Skipping contracted work requires an approved change order.',
      );
  }
  if (action === 'add_optional') {
    const name = input.title.trim();
    if (Array.from(name).length < 3 || Array.from(name).length > 200)
      throw Error('Enter the optional work title in 3 to 200 characters.');
    payload.title = name;
  }
  // photo_id has fixed UUID length, even before verified upload registration.
  if (action === 'complete' && input.photo !== null)
    payload.photo_id =
      input.photo.kind === 'existing'
        ? input.photo.mediaId
        : '00000000-0000-4000-8000-000000000000';
  if (projectStageFieldJsonbSize(payload) > 8000)
    throw Error(
      'The work measurements and note exceed the canonical 8 KB limit.',
    );
  return payload;
}
/** Historical originals keep their exact raw shape even when a corrected
 * canonical minimum prevents a new dispatch. Receipt lookup is read-only. */
export const projectStageFieldOriginalSchema = z
  .object({
    operation: z.literal('stage_field'),
    projectId: uuid,
    target: projectStageFieldTargetSchema,
    values: projectStageFieldFormSchema.extend({
      action: projectStageFieldActionSchema,
    }),
  })
  .strict()
  .refine(
    (command) =>
      command.target.version <= PROJECT_STAGE_FIELD_MAX_VERSION &&
      projectStageFieldActionsForKind(command.target.kind).includes(
        command.values.action,
      ) &&
      [
        command.values.note,
        command.values.userId,
        command.values.crew,
        command.values.reason,
        command.values.changeOrderId,
        command.values.title,
        ...command.values.measurements.flatMap((row) => [
          row.label,
          row.value,
          row.unit,
        ]),
      ].every(validUnicode) &&
      projectStageFieldJsonbSize(command.values) <= 262144,
  );
export const projectStageFieldCommandSchema =
  projectStageFieldOriginalSchema.superRefine((command, context) => {
    try {
      projectStageFieldPayload(command.target, command.values);
    } catch (error) {
      context.addIssue({
        code: 'custom',
        message:
          error instanceof Error ? error.message : 'Review the field form.',
      });
    }
  });
export const projectStageFieldAccessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
    upload: z.boolean(),
  })
  .strict()
  .refine(
    (access) =>
      (!access.upload || access.submit) &&
      (access.complete || (!access.submit && !access.upload)),
  );
export const projectStageFieldSourceSchema = projectStageFieldTargetSchema
  .safeExtend({
    actions: z
      .array(projectStageFieldActionSchema)
      .max(9)
      .refine((actions) => new Set(actions).size === actions.length),
    blockers: z.array(z.string().max(1000)).max(30),
    currentValues: projectStageFieldFormSchema,
  })
  .strict()
  .refine(
    (source) =>
      source.actions.every((action) =>
        projectStageFieldActionsForKind(source.kind).includes(action),
      ) &&
      (source.version <= PROJECT_STAGE_FIELD_MAX_VERSION ||
        source.actions.length === 0) &&
      source.currentValues.action === '' &&
      source.currentValues.photo === null,
  );
export const projectStageFieldDatabaseReceiptSchema = z
  .object({
    organization_id: uuid,
    project_id: uuid,
    stage_id: uuid,
    kind: projectStageFieldKindSchema,
    index: z.number().int().min(0).max(1199),
    submission_id: uuid,
    target: projectStageFieldTargetSchema,
    values: projectStageFieldFormSchema.extend({
      action: projectStageFieldActionSchema,
    }),
    record_id: uuid.nullable(),
    result_index: z.number().int().min(0).max(1199),
    status: projectStageFieldStatusSchema,
    photo_id: uuid.nullable(),
  })
  .strict();
export function projectStageFieldReceiptMatches(
  command: ProjectStageFieldCommand,
  receipt: {
    stageId: string;
    kind: ProjectStageFieldKind;
    index: number;
    recordId: string | null;
    resultIndex: number;
    status: ProjectStageFieldStatus;
    photoId: string | null;
  },
): boolean {
  const { target, values } = command;
  if (
    receipt.stageId !== target.stageId ||
    receipt.kind !== target.kind ||
    receipt.index !== target.index ||
    receipt.status !== projectStageFieldExpectedStatus(target, values.action)
  )
    return false;
  if (values.action === 'add_optional')
    return (
      target.kind === 'work' &&
      receipt.recordId === null &&
      receipt.resultIndex >= 1000 &&
      receipt.resultIndex <= 1199 &&
      receipt.resultIndex > target.index &&
      receipt.photoId === null
    );
  if (receipt.resultIndex !== target.index) return false;
  if (
    target.kind === 'check'
      ? receipt.recordId === null ||
        (target.recordId !== null && receipt.recordId !== target.recordId)
      : receipt.recordId !== null
  )
    return false;
  const selected = projectStageFieldUsesPhoto(target, values.action)
    ? values.photo
    : null;
  if (selected?.kind === 'upload') return receipt.photoId !== null;
  return (
    receipt.photoId === (selected?.mediaId ?? target.photo?.mediaId ?? null)
  );
}

export const projectStageFieldReceiptSchema = z
  .object({
    ok: z.literal(true),
    operation: z.literal('stage_field'),
    projectId: uuid,
    stageId: uuid,
    kind: projectStageFieldKindSchema,
    index: z.number().int().min(0).max(1199),
    submissionId: uuid,
    target: projectStageFieldTargetSchema,
    values: projectStageFieldFormSchema.extend({
      action: projectStageFieldActionSchema,
    }),
    recordId: uuid.nullable(),
    resultIndex: z.number().int().min(0).max(1199),
    status: projectStageFieldStatusSchema,
    photoId: uuid.nullable(),
  })
  .strict()
  .superRefine((receipt, context) => {
    const command = projectStageFieldOriginalSchema.safeParse({
      operation: 'stage_field',
      projectId: receipt.projectId,
      target: receipt.target,
      values: receipt.values,
    });
    if (
      !command.success ||
      !projectStageFieldReceiptMatches(command.data, receipt)
    )
      context.addIssue({
        code: 'custom',
        message: 'The original field receipt does not match its exact command.',
      });
  });
