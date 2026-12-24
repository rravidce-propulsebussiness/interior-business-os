import { z } from 'zod';
import { retainedRawString } from '../../../lib/retained-raw-text';
import {
  PROJECT_STAGE_QC_DECISIONS,
  PROJECT_STAGE_QC_MAX_VERSION,
  PROJECT_STAGE_QC_MIMES,
} from './project-stage-qc-types';

const validUnicode = (value: string) =>
  Array.from(value).every((character) => {
    const point = character.codePointAt(0)!;
    return point !== 0 && !(point >= 0xd800 && point <= 0xdfff);
  });
const text = (min: number, max: number) =>
  z
    .string()
    .max(max * 2)
    .refine(
      (value) =>
        validUnicode(value) &&
        Array.from(value).length >= min &&
        Array.from(value).length <= max,
    );
export function canonicalProjectStageQcNotes(value: string): string {
  return value.replace(/^ +| +$/g, '');
}
/** Keep this byte-for-byte consistent with SiteUpload's multipart filename. */
export function projectStageQcUploadFilename(value: string): string {
  const base = value.split(/[\\/]/).at(-1) ?? '';
  const safe = base.replace(/[^A-Za-z0-9_. -]/g, '_').slice(-150);
  return safe.trim() ? safe : 'attachment';
}
const context = z
  .string()
  .length(69)
  .refine(
    (value) =>
      value[36] === ':' &&
      z.uuid().safeParse(value.slice(0, 36)).success &&
      value === value.toLowerCase() &&
      /^[a-f0-9]{32}$/.test(value.slice(37)),
  );
const title = (max: number) =>
  z
    .string()
    .max(2000)
    .refine((value) => {
      const length = Array.from(value.replace(/^ +| +$/g, '')).length;
      return validUnicode(value) && length >= 3 && length <= max;
    });
export const projectStageQcTargetSchema = z
  .object({
    stageId: z.uuid(),
    stageTitle: title(180),
    index: z.number().int().min(0).max(999),
    title: title(200),
    fieldCheckId: z.uuid(),
    fieldStatus: z.enum(['pending', 'passed', 'failed', 'recheck']),
    fieldActor: z.uuid().nullable(),
    context,
    version: z.number().int().min(0).max(2147483647),
    status: z.enum(['in_progress', 'ready_for_qc']),
  })
  .strict();
const photoMetadata = {
  filename: text(1, 180).refine((value) => !/[\\/\x00-\x1f\x7f]/.test(value)),
  mime: z.enum(PROJECT_STAGE_QC_MIMES),
  byteSize: z.number().int().min(1).max(8388608),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
};
export const projectStageQcPhotoSchema = z
  .object({
    mediaId: z.uuid(),
    generation: z.uuid(),
    version: z.number().int().min(0).max(2147483646),
    ...photoMetadata,
  })
  .strict();
export const projectStageQcUploadSchema = z
  .object({
    kind: z.literal('upload'),
    ...photoMetadata,
    filename: z
      .string()
      .min(1)
      .max(150)
      .regex(/^[A-Za-z0-9_. -]+$/)
      .refine((value) => projectStageQcUploadFilename(value) === value),
  })
  .strict();
export const projectStageQcEvidenceSchema = z.discriminatedUnion('kind', [
  projectStageQcPhotoSchema.extend({ kind: z.literal('existing') }).strict(),
  projectStageQcUploadSchema,
]);
export const projectStageQcFormSchema = z
  .object({
    decision: z.union([z.literal(''), z.enum(PROJECT_STAGE_QC_DECISIONS)]),
    notes: retainedRawString(16000),
    onsite: z.boolean(),
    photo: projectStageQcEvidenceSchema.nullable(),
  })
  .strict();
export const projectStageQcValuesSchema = z
  .object({
    decision: z.enum(PROJECT_STAGE_QC_DECISIONS),
    notes: text(0, 2000).refine(
      (value) => canonicalProjectStageQcNotes(value) === value,
    ),
    onsite: z.literal(true),
    photo: projectStageQcEvidenceSchema,
  })
  .strict();
export const projectStageQcCommandSchema = z
  .object({
    operation: z.literal('stage_qc'),
    projectId: z.uuid(),
    target: projectStageQcTargetSchema.extend({
      version: z.number().int().min(0).max(PROJECT_STAGE_QC_MAX_VERSION),
    }),
    values: projectStageQcValuesSchema,
  })
  .strict()
  .refine(
    ({ target, values }) =>
      values.decision !== 'passed' || target.fieldStatus === 'passed',
  );
export const projectStageQcSourceSchema = projectStageQcTargetSchema
  .extend({
    decisions: z
      .array(z.enum(PROJECT_STAGE_QC_DECISIONS))
      .max(2)
      .refine((values) => new Set(values).size === values.length),
    blockers: z.array(text(1, 1000)).max(20),
  })
  .strict()
  .refine(
    (source) =>
      (!source.decisions.includes('passed') ||
        source.fieldStatus === 'passed') &&
      (source.version <= PROJECT_STAGE_QC_MAX_VERSION ||
        source.decisions.length === 0),
  );
export const projectStageQcDatabaseReceiptSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    stage_id: z.uuid(),
    index: z.number().int().min(0).max(999),
    submission_id: z.uuid(),
    review_id: z.uuid(),
    photo_id: z.uuid(),
    target: projectStageQcTargetSchema,
    values: projectStageQcValuesSchema,
    rework_required: z.boolean(),
  })
  .strict();
