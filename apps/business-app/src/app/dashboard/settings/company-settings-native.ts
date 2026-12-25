import { z } from 'zod';
import {
  companySettingsFormSchema,
  companySettingsFormSchemas,
  companySettingsReceiptSchema,
  companySettingsSourceKeySchema,
  companySettingsSourceSchema,
  companySettingsTargetSchema,
  companySettingsValidText,
} from './company-settings-schema';
import {
  companySettingsCommand,
  companySettingsOriginal,
  sameCompanySettingsForm,
  sameCompanySettingsTarget,
} from './company-settings-model';
import {
  COMPANY_SETTINGS_IMAGE_FIELDS,
  type CompanySettingsView,
  type CompanySettingsAttachments,
} from './company-settings-types';
export const companySettingsHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const companySettingsIdentitySchema = z
  .object({ organizationId: z.uuid(), key: companySettingsSourceKeySchema })
  .strict();
export type CompanySettingsIdentity = z.infer<
  typeof companySettingsIdentitySchema
>;
export const companySettingsCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,3})$/);
export const companySettingsImageFieldSchema = z.enum(
  COMPANY_SETTINGS_IMAGE_FIELDS,
);
export const companySettingsAttachmentSchema = z
  .object({
    key: z.uuid(),
    name: z.string().min(1).max(1024).refine(companySettingsValidText),
    mime: z.enum(['image/png', 'image/jpeg']),
    byteSize: z.number().int().min(1).max(12000000),
    sha256: companySettingsHashSchema,
    bytes: z.number().int().min(0).max(12000000),
    complete: z.boolean(),
    preparedHash: companySettingsHashSchema.nullable(),
  })
  .strict()
  .refine(
    (value) =>
      value.bytes <= value.byteSize &&
      (!value.complete || value.bytes === value.byteSize) &&
      (!value.preparedHash || value.complete),
  );
export const companySettingsAttachmentsSchema = z
  .object({
    logoDataUri: companySettingsAttachmentSchema.optional(),
    coverImageDataUri: companySettingsAttachmentSchema.optional(),
    detailImageDataUri: companySettingsAttachmentSchema.optional(),
    materialsImageDataUri: companySettingsAttachmentSchema.optional(),
  })
  .strict()
  .transform((value, context): CompanySettingsAttachments => {
    const files: CompanySettingsAttachments = {};
    for (const field of COMPANY_SETTINGS_IMAGE_FIELDS) {
      const file = value[field];
      if (Object.hasOwn(value, field) && file === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'An attachment must have its complete descriptor.',
        });
        return z.NEVER;
      }
      if (file !== undefined) files[field] = file;
    }
    return files;
  })
  .refine(
    (value) =>
      new Set(Object.values(value).map((item) => item.key)).size ===
      Object.keys(value).length,
  );
const viewSchema = companySettingsIdentitySchema
  .extend({
    supported: z.literal(true),
    token: companySettingsHashSchema,
    target: companySettingsTargetSchema,
    currentTarget: companySettingsTargetSchema.nullable(),
    values: companySettingsFormSchema.nullable(),
    currentValues: companySettingsFormSchema.nullable(),
    currentValuesHash: companySettingsHashSchema
      .nullable()
      .optional()
      .default(null),
    attachments: companySettingsAttachmentsSchema,
    status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
    conflict: z.boolean(),
    message: z.string().max(2000),
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canStartCurrent: z.boolean(),
    canStartFresh: z.boolean(),
    submissionId: z.uuid().nullable(),
    receipt: companySettingsReceiptSchema.nullable(),
    receiptRequested: z.literal(true).optional(),
  })
  .strict();
const unavailable =
  'The exact saved company settings could not be confirmed. Original inputs and images remain retained.';
export function decodeCompanySettingsView(
  reply: unknown,
  identity: CompanySettingsIdentity,
): CompanySettingsView {
  const parsed = viewSchema.safeParse(reply);
  if (!parsed.success) throw Error(unavailable);
  const v = parsed.data;
  if (
    v.organizationId !== identity.organizationId ||
    v.key !== identity.key ||
    v.target.key !== identity.key ||
    (v.currentTarget && v.currentTarget.key !== identity.key) ||
    (v.target.section !== 'branding' &&
      Object.keys(v.attachments).length > 0) ||
    (v.values &&
      !companySettingsFormSchemas[v.target.section].safeParse(v.values)
        .success) ||
    (!['branding', 'draft_branding'].includes(v.target.section) &&
      v.target.recordId !== v.organizationId) ||
    (!v.currentTarget &&
      (v.currentValues !== null ||
        v.currentValuesHash !== null ||
        !v.values ||
        v.canSave ||
        v.canSubmit ||
        v.canStartCurrent ||
        v.canStartFresh)) ||
    (v.currentTarget &&
      (!v.currentValues ||
        !companySettingsSourceSchema.safeParse({
          target: v.currentTarget,
          values: v.currentValues,
          submit: false,
          blockers: [],
        }).success ||
        (!['branding', 'draft_branding'].includes(v.currentTarget.section) &&
          v.currentTarget.recordId !== v.organizationId)))
  )
    throw Error(unavailable);
  if (v.status === 'draft') {
    if (
      v.submissionId !== null ||
      v.receipt !== null ||
      v.canStartCurrent ||
      ((v.conflict ||
        !v.currentTarget ||
        !sameCompanySettingsTarget(v.target, v.currentTarget)) &&
        (v.canSave || v.canSubmit)) ||
      (v.canSubmit &&
        (!v.canSave ||
          !v.values ||
          !companySettingsCommand(v.organizationId, v.target, v.values) ||
          Object.values(v.attachments).some(
            (item) => !item.complete || !item.preparedHash,
          )))
    )
      throw Error(unavailable);
  } else if (
    !v.values ||
    !v.submissionId ||
    v.canSave ||
    v.canSubmit ||
    v.canStartFresh ||
    !companySettingsOriginal(v.organizationId, v.target, v.values) ||
    Object.values(v.attachments).some(
      (item) => !item.complete || !item.preparedHash,
    ) ||
    (v.status === 'done'
      ? !v.receipt ||
        v.receipt.organizationId !== v.organizationId ||
        v.receipt.submissionId !== v.submissionId ||
        !sameCompanySettingsTarget(v.receipt.target, v.target) ||
        !sameCompanySettingsForm(v.receipt.values, v.values)
      : v.receipt !== null) ||
    (v.status !== 'done' && v.canStartCurrent)
  )
    throw Error(unavailable);
  if (
    v.canStartCurrent &&
    (!v.currentTarget ||
      (v.currentTarget.context === v.target.context &&
        v.currentTarget.version <= v.target.version))
  )
    throw Error(unavailable);
  const { receiptRequested, ...core } = v;
  void receiptRequested;
  return core;
}
const historyItem = z
  .object({
    id: companySettingsHashSchema,
    status: z.enum(['draft', 'done', 'cancelled']),
    target: companySettingsTargetSchema,
    values: companySettingsFormSchema,
    attachments: companySettingsAttachmentsSchema,
  })
  .strict();
export const companySettingsHistorySchema = companySettingsIdentitySchema
  .extend({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(historyItem).max(4),
        next: companySettingsCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export const companySettingsSavedSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            companySettingsIdentitySchema
              .extend({
                section: companySettingsTargetSchema.shape.section,
                title: companySettingsTargetSchema.shape.title,
              })
              .strict(),
          )
          .max(4),
        next: companySettingsCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
