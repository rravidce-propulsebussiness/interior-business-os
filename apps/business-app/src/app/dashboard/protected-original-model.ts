import { z } from 'zod';
import {
  companySettingsFormSchema,
  companySettingsFormSchemas,
  companySettingsReceiptSchema,
  companySettingsSectionForKey,
  companySettingsSourceKeySchema,
  companySettingsTargetSchema,
  companySettingsValidText,
} from './settings/company-settings-schema';
import { companySettingsAttachmentsSchema } from './settings/company-settings-native';
import { companySettingsCommand } from './settings/company-settings-model';
import { companySettingsSectionTab } from './settings/company-settings-review';
import {
  projectMaterialTransitionFormSchema,
  projectMaterialTransitionTargetSchema,
  projectMaterialTransitionReceiptSchema,
} from './projects/project-material-transition-schema';
import { projectMaterialTransitionCommand } from './projects/project-material-transition-model';
import {
  projectProcurementOperationSchema,
  projectProcurementTargetSchema,
  projectProcurementFormSchema,
  projectProcurementReceiptSchema,
  projectProcurementTargetBelongs,
} from './projects/project-procurement-native';
import {
  parseProjectProcurementForm,
  parseProjectProcurementTarget,
  projectProcurementCommand,
  projectProcurementReceiptMatches,
} from './projects/project-procurement-model';
import {
  operationRequestActionSchema,
  operationRequestCommand,
} from './operations/operation-request-model';
import {
  operationRequestOriginalSchema,
  operationRequestTargetSchema,
  operationRequestCreateFormSchema,
  operationRequestApproveFormSchema,
  operationRequestReasonFormSchema,
  operationRequestSubmitFormSchema,
  operationRequestReceiptSchema,
  operationRequestReceiptMatches,
} from './operations/operation-request-schema';
import { operationRequestTargetBelongs } from './operations/operation-request-native';
import { operationRequestLink } from './operations/operation-request-review';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().max(2000).refine(companySettingsValidText);
export const protectedOriginalCursorSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(companySettingsValidText);
export const protectedOriginalRefSchema = z.discriminatedUnion('family', [
  z
    .object({
      family: z.literal('legacy_request_creation'),
      sourceMenu: hash,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('operation_request'),
      sourceMenu: hash,
      operation: operationRequestActionSchema,
      projectId: z.uuid(),
      recordId: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('company_settings'),
      sourceMenu: hash,
      organizationId: z.uuid(),
      key: companySettingsSourceKeySchema,
    })
    .strict(),
  z
    .object({
      family: z.literal('material_transition'),
      sourceMenu: hash,
      projectId: z.uuid(),
      materialId: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('project_procurement'),
      sourceMenu: hash,
      operation: projectProcurementOperationSchema,
      projectId: z.uuid(),
      recordId: z.uuid(),
    })
    .strict()
    .refine(
      (r) =>
        r.operation !== 'material_order_permission' ||
        r.recordId === r.projectId,
    ),
]);
export type ProtectedOriginalRef = z.infer<typeof protectedOriginalRefSchema>;
const status = z.enum([
  'draft',
  'pending',
  'sending',
  'review',
  'done',
  'history',
]);
const target = z.union([
  operationRequestTargetSchema,
  companySettingsTargetSchema,
  projectMaterialTransitionTargetSchema,
  projectProcurementTargetSchema,
]);
const values = z.union([
  operationRequestCreateFormSchema,
  operationRequestApproveFormSchema,
  operationRequestReasonFormSchema,
  operationRequestSubmitFormSchema,
  companySettingsFormSchema,
  projectMaterialTransitionFormSchema,
  projectProcurementFormSchema,
]);
const receipt = z.union([
  operationRequestReceiptSchema,
  companySettingsReceiptSchema,
  projectMaterialTransitionReceiptSchema,
  projectProcurementReceiptSchema,
]);
const record = z
  .object({
    target: target.nullable(),
    values: values.nullable(),
    submissionId: z.uuid().nullable(),
    receipt: receipt.nullable(),
    attachments: companySettingsAttachmentsSchema.nullable(),
  })
  .strict();
const legacyInput = z
  .object({
    section: z.literal('operation_create'),
    projectId: z.uuid(),
    values: z
      .object({
        action: z.literal('request_create'),
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyAcknowledgment = z
  .object({
    kind: z.literal('stored_legacy_evidence'),
    remoteId: z.uuid().nullable(),
    acknowledgedVersion: z.number().int().nonnegative().nullable(),
    receipt: z.record(z.string(), z.json()).nullable(),
  })
  .strict();
const viewSchema = record
  .extend({
    supported: z.literal(true),
    ref: protectedOriginalRefSchema,
    token: hash,
    status,
    readOnly: z.literal(true),
    canSave: z.literal(false),
    canSubmit: z.literal(false),
    canCancel: z.literal(false),
    canCheckReceipt: z.boolean(),
    hasHistory: z.boolean(),
    message: text,
    receiptRequested: z.literal(true).optional(),
    canRestore: z.literal(false).optional(),
    canRequeue: z.literal(false).optional(),
    legacyInput: legacyInput.optional(),
    legacyAcknowledgment: legacyAcknowledgment.nullable().optional(),
  })
  .strict();
export type ProtectedOriginalView = z.infer<typeof viewSchema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    saved: z
      .object({
        items: z
          .array(
            z
              .object({
                ref: protectedOriginalRefSchema,
                title: text.refine((v) => v.length > 0),
                status,
                hasHistory: z.boolean(),
              })
              .strict(),
          )
          .max(4),
        nextCursor: protectedOriginalCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type ProtectedOriginalPage = z.infer<typeof listSchema>['saved'];
const historyItemSchema = record
  .extend({
    id: hash,
    status: z.enum(['draft', 'done', 'cancelled']),
    target,
    values,
  })
  .strict();
const historySchema = z
  .object({
    supported: z.literal(true),
    ref: protectedOriginalRefSchema,
    history: z
      .object({
        items: z.array(historyItemSchema).max(4),
        nextCursor: protectedOriginalCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type ProtectedOriginalHistoryItem = z.infer<typeof historyItemSchema>;
export type ProtectedOriginalHistoryPage = z.infer<
  typeof historySchema
>['history'];
export const protectedOriginalUnavailable =
  'This original could not be verified with current access. Its saved text, evidence and history remain protected on this phone.';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
export function protectedOriginalFingerprint(value: unknown): string {
  return JSON.stringify(canonical(value));
}
export function protectedOriginalRefKey(ref: ProtectedOriginalRef): string {
  return protectedOriginalFingerprint(protectedOriginalRefSchema.parse(ref));
}
function exact(a: unknown, b: unknown): boolean {
  return protectedOriginalFingerprint(a) === protectedOriginalFingerprint(b);
}

/** Validate the captured source and original command, never today's write policy. */
function validOriginal(
  ref: ProtectedOriginalRef,
  item: z.infer<typeof record> &
    Partial<
      Pick<
        ProtectedOriginalView,
        'canRestore' | 'canRequeue' | 'legacyInput' | 'legacyAcknowledgment'
      >
    >,
  state: ProtectedOriginalView['status'] | 'cancelled',
): boolean {
  if (ref.family === 'legacy_request_creation')
    return (
      ['pending', 'sending', 'review', 'done'].includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      item.legacyInput?.projectId === ref.projectId &&
      item.legacyAcknowledgment !== undefined
    );
  if (
    item.canRestore !== undefined ||
    item.canRequeue !== undefined ||
    item.legacyInput !== undefined ||
    item.legacyAcknowledgment !== undefined
  )
    return false;
  if (
    ref.family === 'company_settings'
      ? item.attachments === null
      : item.attachments !== null
  )
    return false;
  if (state === 'history')
    return (
      item.target === null &&
      item.values === null &&
      item.submissionId === null &&
      item.receipt === null &&
      (!item.attachments || Object.keys(item.attachments).length === 0)
    );
  if (!item.target || !item.values) return false;
  if (state === 'draft' && (item.submissionId || item.receipt)) return false;
  if (state !== 'done' && item.receipt) return false;
  if (!['draft', 'cancelled'].includes(state) && !item.submissionId)
    return false;
  if (state === 'done' && !item.receipt) return false;
  if (ref.family === 'company_settings') {
    const t = companySettingsTargetSchema.safeParse(item.target),
      v = companySettingsFormSchema.safeParse(item.values);
    if (
      !t.success ||
      !v.success ||
      t.data.key !== ref.key ||
      (!['branding', 'draft_branding'].includes(t.data.section) &&
        t.data.recordId !== ref.organizationId) ||
      !companySettingsFormSchemas[t.data.section].safeParse(v.data).success ||
      (t.data.section !== 'branding' &&
        Object.keys(item.attachments ?? {}).length > 0)
    )
      return false;
    if (
      item.submissionId &&
      (!companySettingsCommand(ref.organizationId, t.data, v.data) ||
        Object.values(item.attachments ?? {}).some(
          (file) => !file.complete || !file.preparedHash,
        ))
    )
      return false;
    if (item.receipt) {
      const r = companySettingsReceiptSchema.safeParse(item.receipt);
      return (
        r.success &&
        r.data.organizationId === ref.organizationId &&
        r.data.submissionId === item.submissionId &&
        exact(r.data.target, t.data) &&
        exact(r.data.values, item.values)
      );
    }
    return true;
  }
  if (ref.family === 'material_transition') {
    const t = projectMaterialTransitionTargetSchema.safeParse(item.target),
      v = projectMaterialTransitionFormSchema.safeParse(item.values);
    if (!t.success || !v.success || t.data.materialId !== ref.materialId)
      return false;
    if (
      item.submissionId &&
      !projectMaterialTransitionCommand(ref.projectId, t.data, v.data)
    )
      return false;
    if (item.receipt) {
      const r = projectMaterialTransitionReceiptSchema.safeParse(item.receipt);
      return (
        r.success &&
        r.data.projectId === ref.projectId &&
        r.data.materialId === ref.materialId &&
        r.data.submissionId === item.submissionId &&
        exact(r.data.target, t.data) &&
        exact(r.data.values, v.data)
      );
    }
    return true;
  }
  if (ref.family === 'operation_request') {
    const original = operationRequestOriginalSchema.safeParse({
      operation: ref.operation,
      projectId: ref.projectId,
      target: item.target,
      values: item.values,
    });
    if (
      !original.success ||
      !operationRequestTargetBelongs(ref, original.data.target) ||
      (state !== 'draft' && !item.submissionId)
    )
      return false;
    const command = operationRequestCommand(
      ref.operation,
      ref.projectId,
      original.data.target,
      original.data.values,
    );
    if (item.submissionId && !command) return false;
    return (
      !item.receipt ||
      Boolean(
        command &&
        item.submissionId &&
        operationRequestReceiptMatches(
          item.receipt,
          command,
          item.submissionId,
        ),
      )
    );
  }
  if (!projectProcurementTargetBelongs(ref, item.target)) return false;
  try {
    const v = parseProjectProcurementForm(ref.operation, item.values),
      t = parseProjectProcurementTarget(ref.operation, item.target);
    if (item.submissionId && !projectProcurementCommand(ref, t, v))
      return false;
    return (
      !item.receipt ||
      (!!item.submissionId &&
        projectProcurementReceiptMatches(
          item.receipt,
          ref,
          t,
          v,
          item.submissionId,
        ))
    );
  } catch {
    return false;
  }
}

export function decodeProtectedOriginalPage(
  reply: unknown,
): ProtectedOriginalPage {
  const p = listSchema.safeParse(reply);
  if (
    !p.success ||
    new Set(p.data.saved.items.map((item) => protectedOriginalRefKey(item.ref)))
      .size !== p.data.saved.items.length ||
    p.data.saved.items.some(
      (item) =>
        (item.status === 'history' && !item.hasHistory) ||
        (item.ref.family === 'legacy_request_creation' &&
          (item.hasHistory ||
            !['pending', 'sending', 'review', 'done'].includes(item.status))),
    )
  )
    throw Error(protectedOriginalUnavailable);
  return p.data.saved;
}
export function decodeProtectedOriginalView(
  reply: unknown,
  ref: ProtectedOriginalRef,
  receiptRequest = false,
): ProtectedOriginalView {
  const p = viewSchema.safeParse(reply);
  if (
    !p.success ||
    protectedOriginalRefKey(p.data.ref) !== protectedOriginalRefKey(ref) ||
    !validOriginal(ref, p.data, p.data.status) ||
    (p.data.status === 'history' && !p.data.hasHistory) ||
    (p.data.ref.family === 'legacy_request_creation' &&
      (p.data.hasHistory || p.data.canCheckReceipt || receiptRequest)) ||
    (p.data.canCheckReceipt &&
      (!['sending', 'review'].includes(p.data.status) ||
        !p.data.submissionId)) ||
    (receiptRequest
      ? p.data.receiptRequested !== true
      : p.data.receiptRequested !== undefined)
  )
    throw Error(protectedOriginalUnavailable);
  return p.data;
}
export function decodeProtectedOriginalHistory(
  reply: unknown,
  ref: ProtectedOriginalRef,
): ProtectedOriginalHistoryPage {
  const p = historySchema.safeParse(reply);
  if (
    !p.success ||
    protectedOriginalRefKey(p.data.ref) !== protectedOriginalRefKey(ref) ||
    new Set(p.data.history.items.map((item) => item.id)).size !==
      p.data.history.items.length ||
    (ref.family === 'legacy_request_creation' &&
      (p.data.history.items.length !== 0 ||
        p.data.history.nextCursor !== null)) ||
    p.data.history.items.some((item) => !validOriginal(ref, item, item.status))
  )
    throw Error(protectedOriginalUnavailable);
  return p.data.history;
}
/** A receipt can advance the original's status, but cannot replace any input. */
export function sameProtectedOriginal(
  before: ProtectedOriginalView,
  after: ProtectedOriginalView,
): boolean {
  return (
    protectedOriginalRefKey(before.ref) ===
      protectedOriginalRefKey(after.ref) &&
    exact(before.target, after.target) &&
    exact(before.values, after.values) &&
    exact(before.legacyInput ?? null, after.legacyInput ?? null) &&
    (!before.legacyAcknowledgment ||
      exact(before.legacyAcknowledgment, after.legacyAcknowledgment)) &&
    before.submissionId === after.submissionId &&
    exact(before.attachments, after.attachments) &&
    (before.status !== 'done' ||
      (after.status === 'done' &&
        exact(before.receipt, after.receipt) &&
        exact(
          before.legacyAcknowledgment ?? null,
          after.legacyAcknowledgment ?? null,
        ))) &&
    (before.status !== 'history' || after.status === 'history') &&
    (before.status !== 'draft' || after.status === 'draft') &&
    (!['sending', 'review'].includes(before.status) ||
      ['sending', 'review', 'done'].includes(after.status))
  );
}
/** Build only existing local routes. The original reference never becomes a URL. */
export function protectedOriginalCurrentLink(
  ref: ProtectedOriginalRef,
): string {
  const r = protectedOriginalRefSchema.parse(ref);
  if (r.family === 'legacy_request_creation')
    return operationRequestLink('request_create', r.projectId, null);
  if (r.family === 'operation_request')
    return operationRequestLink(
      r.operation,
      r.projectId,
      r.operation === 'request_create' ? null : r.recordId,
    );
  if (r.family === 'company_settings') {
    const section = companySettingsSectionForKey(r.key);
    if (!section) throw Error(protectedOriginalUnavailable);
    return '/dashboard/settings?tab=' + companySettingsSectionTab(section);
  }
  return (
    '/dashboard/projects/' +
    r.projectId +
    (r.family === 'project_procurement' &&
    r.operation === 'material_order_permission'
      ? '/team'
      : '/procurement')
  );
}
