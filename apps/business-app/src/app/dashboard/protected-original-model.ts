import {
  operationWorkOrderActionSchema,
  operationWorkOrderCommand,
} from './operations/operation-work-order-model';
import {
  operationWorkOrderOriginalSchema,
  operationWorkOrderTargetSchema,
  operationWorkOrderSourceSchema,
  operationWorkOrderChoicesSchema,
  operationWorkOrderReceiptSchema,
  operationWorkOrderReceiptMatches,
  operationWorkOrderFields,
} from './operations/operation-work-order-schema';
import { operationWorkOrderTargetBelongs } from './operations/operation-work-order-native';
import { operationWorkOrderLink } from './operations/operation-work-order-review';
import {
  operationSnagActionSchema,
  operationSnagIdentitySchema,
  operationSnagReviewSchema,
  operationSnagSourceSchema,
  operationSnagTargetSchema,
  operationSnagBytes,
  operationSnagUuidSchema,
} from './operations/operation-snag-schema';
import {
  operationSnagSubmission,
  operationSnagReviewBelongs,
  operationSnagReceiptSchema,
  operationSnagReceiptMatches,
  parseOperationSnagRaw,
} from './operations/operation-snag-model';
import {
  operationSnagCreateFormSchema,
  operationSnagAssignFormSchema,
  operationSnagTransitionFormSchema,
} from './operations/operation-snag-command';
import { OPERATION_SNAG_MAX_RETAINED_BYTES } from './operations/operation-snag-types';
import { operationSnagCurrentLink } from './operations/operation-snag-review';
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
import { companySettingsOriginal } from './settings/company-settings-model';
import { companySettingsSectionTab } from './settings/company-settings-review';
import {
  projectMaterialTransitionFormSchema,
  projectMaterialTransitionTargetSchema,
  projectMaterialTransitionReceiptSchema,
} from './projects/project-material-transition-schema';
import { projectMaterialTransitionOriginal } from './projects/project-material-transition-model';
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
  projectProcurementOriginal,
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
import {
  operationHandoverActionSchema,
  operationHandoverCommand,
  operationHandoverTemplatesSchema,
  sameOperationHandoverTarget,
} from './operations/operation-handover-model';
import {
  operationHandoverCreateFormSchema,
  operationHandoverFormSchema,
  operationHandoverOriginalSchema,
  operationHandoverReceiptMatches,
  operationHandoverReceiptSchema,
  operationHandoverSourceSchema,
  operationHandoverTargetSchema,
} from './operations/operation-handover-schema';
import { operationHandoverTargetBelongs } from './operations/operation-handover-native';
import { operationHandoverLink } from './operations/operation-handover-review';
import {
  operationPlanActionSchema,
  operationPlanCommand,
  operationPlanManagersSchema,
  operationPlanReceiptSourceMatches,
  sameOperationPlanTarget,
} from './operations/operation-plan-model';
import {
  operationPlanCreateFormSchema,
  operationPlanRevisionFormSchema,
  operationPlanStatusFormSchema,
  operationPlanIdentityFormSchema,
  operationPlanOriginalSchema,
  operationPlanReceiptMatches,
  operationPlanReceiptSchema,
  operationPlanSourceSchema,
  operationPlanTargetSchema,
} from './operations/operation-plan-schema';
import { operationPlanTargetBelongs } from './operations/operation-plan-native';
import { operationPlanLink } from './operations/operation-plan-review';
import {
  operationStructureActionSchema,
  operationStructureEntitySchema,
  operationStructureIdentitySchema,
  operationStructureEntity,
  operationStructureCommand,
  operationStructureOriginalSourceSchema,
  operationStructureOriginalSourceBelongs,
  operationStructureReceiptSchema,
  operationStructureReceiptMatches,
  operationStructureTargetBelongs,
} from './operations/operation-structure-model';
import {
  operationStructureOriginalSchema,
  operationStructureTargetSchema,
  operationStructureWorkFormSchema,
  operationStructureMilestoneFormSchema,
  operationStructureTaskFormSchema,
  operationStructureDependencyFormSchema,
} from './operations/operation-structure-command';
import { operationStructureCurrentLink } from './operations/operation-structure-review';

import {
  operationInspectionActionSchema,
  operationInspectionIdentitySchema,
  operationInspectionReviewSchema,
  operationInspectionSourceSchema,
  operationInspectionTargetSchema,
  operationInspectionBytes,
  operationInspectionUuidSchema,
} from './operations/operation-inspection-schema';
import {
  operationInspectionSubmission,
  operationInspectionTargetBelongs,
  operationInspectionReceiptSchema,
  operationInspectionReceiptMatches,
  parseOperationInspectionRaw,
} from './operations/operation-inspection-model';
import {
  operationInspectionCreateFormSchema,
  operationInspectionSaveFormSchema,
  operationInspectionApproveFormSchema,
} from './operations/operation-inspection-command';
import { OPERATION_INSPECTION_MAX_RETAINED_BYTES } from './operations/operation-inspection-types';
import { operationInspectionCurrentLink } from './operations/operation-inspection-review';
import {
  operationStockActionSchema,
  operationStockIdentitySchema,
  operationStockReviewSchema,
  operationStockSourceSchema,
  operationStockTargetSchema,
  operationStockBytes,
  operationStockUuidSchema,
} from './operations/operation-stock-schema';
import {
  operationStockSubmission,
  operationStockReceiptSchema,
  operationStockReceiptMatches,
} from './operations/operation-stock-model';
import {
  operationStockFormSchemas,
  parseOperationStockForm,
} from './operations/operation-stock-command';
import {
  OPERATION_STOCK_COMPANY_ACTIONS,
  OPERATION_STOCK_MAX_RETAINED_BYTES,
} from './operations/operation-stock-types';
import { operationStockCurrentLink } from './operations/operation-stock-review';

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
      family: z.literal('operation_stock'),
      sourceMenu: hash,
      operation: operationStockActionSchema,
      projectId: operationStockUuidSchema.nullable(),
      mode: z.literal('creation'),
      recordId: operationStockUuidSchema,
    })
    .strict()
    .refine(
      (ref) =>
        operationStockIdentitySchema.safeParse({
          operation: ref.operation,
          projectId: ref.projectId,
          mode: ref.mode,
          recordId: ref.recordId,
        }).success,
    ),
  z
    .object({
      family: z.literal('legacy_stock_record'),
      sourceMenu: hash,
      projectId: operationStockUuidSchema.nullable(),
      key: operationStockUuidSchema,
    })
    .strict(),
  z
    .object({
      family: z.literal('operation_snag'),
      sourceMenu: hash,
      operation: operationSnagActionSchema,
      projectId: operationSnagUuidSchema,
      mode: z.enum(['creation', 'record']),
      recordId: operationSnagUuidSchema,
    })
    .strict()
    .refine(
      (ref) =>
        operationSnagIdentitySchema.safeParse({
          operation: ref.operation,
          projectId: ref.projectId,
          mode: ref.mode,
          recordId: ref.recordId,
        }).success,
    ),
  z
    .object({
      family: z.literal('legacy_snag_record'),
      sourceMenu: hash,
      projectId: operationSnagUuidSchema,
      key: operationSnagUuidSchema,
    })
    .strict(),
  z
    .object({
      family: z.literal('operation_inspection'),
      sourceMenu: hash,
      operation: operationInspectionActionSchema,
      projectId: operationInspectionUuidSchema,
      mode: z.enum(['creation', 'record']),
      recordId: operationInspectionUuidSchema,
    })
    .strict()
    .refine(
      (ref) =>
        operationInspectionIdentitySchema.safeParse({
          operation: ref.operation,
          projectId: ref.projectId,
          mode: ref.mode,
          recordId: ref.recordId,
        }).success,
    ),
  z
    .object({
      family: z.literal('legacy_inspection_creation'),
      sourceMenu: hash,
      projectId: operationInspectionUuidSchema,
      key: operationInspectionUuidSchema,
    })
    .strict(),
  z
    .object({
      family: z.literal('legacy_inspection_record'),
      sourceMenu: hash,
      projectId: operationInspectionUuidSchema,
      key: operationInspectionUuidSchema,
    })
    .strict(),
  operationStructureIdentitySchema
    .safeExtend({ family: z.literal('operation_structure'), sourceMenu: hash })
    .strict(),
  z
    .object({
      family: z.literal('legacy_structure_creation'),
      sourceMenu: hash,
      entity: operationStructureEntitySchema,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('legacy_structure_record'),
      sourceMenu: hash,
      entity: operationStructureEntitySchema,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('legacy_plan_creation'),
      sourceMenu: hash,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('legacy_plan_record'),
      sourceMenu: hash,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('operation_plan'),
      sourceMenu: hash,
      operation: operationPlanActionSchema,
      projectId: z.uuid(),
      recordId: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('legacy_handover_creation'),
      sourceMenu: hash,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('legacy_handover_record'),
      sourceMenu: hash,
      projectId: z.uuid(),
      key: z.uuid(),
    })
    .strict(),
  z
    .object({
      family: z.literal('operation_handover'),
      sourceMenu: hash,
      operation: operationHandoverActionSchema,
      projectId: z.uuid(),
      recordId: z.uuid(),
    })
    .strict(),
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
      family: z.literal('legacy_work_order_record'),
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
      family: z.literal('operation_work_order'),
      sourceMenu: hash,
      operation: operationWorkOrderActionSchema,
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
export function isLegacyProtectedOriginal(
  ref: ProtectedOriginalRef,
): ref is Extract<
  ProtectedOriginalRef,
  {
    family:
      | 'legacy_work_order_record'
      | 'legacy_request_creation'
      | 'legacy_handover_creation'
      | 'legacy_handover_record'
      | 'legacy_plan_creation'
      | 'legacy_plan_record'
      | 'legacy_structure_creation'
      | 'legacy_structure_record'
      | 'legacy_inspection_creation'
      | 'legacy_inspection_record'
      | 'legacy_stock_record'
      | 'legacy_snag_record';
  }
> {
  return (
    ref.family === 'legacy_work_order_record' ||
    ref.family === 'legacy_request_creation' ||
    ref.family === 'legacy_handover_creation' ||
    ref.family === 'legacy_handover_record' ||
    ref.family === 'legacy_plan_creation' ||
    ref.family === 'legacy_plan_record' ||
    ref.family === 'legacy_structure_creation' ||
    ref.family === 'legacy_structure_record' ||
    ref.family === 'legacy_inspection_creation' ||
    ref.family === 'legacy_inspection_record' ||
    ref.family === 'legacy_stock_record' ||
    ref.family === 'legacy_snag_record'
  );
}
const status = z.enum([
  'draft',
  'pending',
  'sending',
  'review',
  'done',
  'history',
]);
const target = z.union([
  operationWorkOrderTargetSchema,
  operationSnagTargetSchema,
  operationStockTargetSchema,
  operationInspectionTargetSchema,
  operationStructureTargetSchema,
  operationPlanTargetSchema,
  operationHandoverTargetSchema,
  operationRequestTargetSchema,
  companySettingsTargetSchema,
  projectMaterialTransitionTargetSchema,
  projectProcurementTargetSchema,
]);
const values = z.union([
  z.record(z.string(), z.string()),
  operationSnagCreateFormSchema,
  operationSnagAssignFormSchema,
  operationSnagTransitionFormSchema,
  operationStockFormSchemas.stock_purchase_receipt,
  operationStockFormSchemas.stock_transfer,
  operationStockFormSchemas.stock_issue_to_site,
  operationStockFormSchemas.stock_return_from_site,
  operationStockFormSchemas.stock_consumption,
  operationStockFormSchemas.stock_scrap,
  operationStockFormSchemas.stock_damage,
  operationStockFormSchemas.stock_adjustment,
  operationStockFormSchemas.stock_count,
  operationStockFormSchemas.stock_reversal,

  operationInspectionCreateFormSchema,
  operationInspectionSaveFormSchema,
  operationInspectionApproveFormSchema,
  operationStructureWorkFormSchema,
  operationStructureMilestoneFormSchema,
  operationStructureTaskFormSchema,
  operationStructureDependencyFormSchema,
  operationPlanCreateFormSchema,
  operationPlanRevisionFormSchema,
  operationPlanStatusFormSchema,
  operationPlanIdentityFormSchema,
  operationHandoverCreateFormSchema,
  operationHandoverFormSchema,
  operationRequestCreateFormSchema,
  operationRequestApproveFormSchema,
  operationRequestReasonFormSchema,
  operationRequestSubmitFormSchema,
  companySettingsFormSchema,
  projectMaterialTransitionFormSchema,
  projectProcurementFormSchema,
]);
const receipt = z.union([
  operationWorkOrderReceiptSchema,
  operationSnagReceiptSchema,
  operationStockReceiptSchema,
  operationInspectionReceiptSchema,
  operationStructureReceiptSchema,
  operationPlanReceiptSchema,
  operationHandoverReceiptSchema,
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
    source: z
      .union([
        operationWorkOrderSourceSchema,
        operationHandoverSourceSchema,
        operationPlanSourceSchema,
        operationStructureOriginalSourceSchema,
        operationInspectionSourceSchema,
        operationStockSourceSchema,
        operationSnagSourceSchema,
      ])
      .nullable()
      .optional(),
    review: z
      .union([
        operationInspectionReviewSchema,
        operationStockReviewSchema,
        operationSnagReviewSchema,
      ])
      .nullable()
      .optional(),
    choices: operationWorkOrderChoicesSchema.optional(),
    templates: operationHandoverTemplatesSchema.optional(),
    managers: operationPlanManagersSchema.optional(),
  })
  .strict();
const legacyWorkOrderInput = z
  .object({
    section: z.enum(['operations', 'operation_create']),
    projectId: z.uuid(),
    values: z
      .object({
        action: operationWorkOrderActionSchema,
        input: z.record(z.string(), z.union([z.string(), z.number()])),
      })
      .strict(),
  })
  .strict()
  .refine((v) => {
    const operation = v.values.action,
      raw = v.values.input;
    const allowed = new Set([
      ...operationWorkOrderFields(operation).map((f) => f.key),
      'id',
      'version',
      'project_id',
    ]);
    return (
      Object.keys(raw).every((k) => allowed.has(k)) &&
      (raw.project_id === undefined || raw.project_id === v.projectId) &&
      (operation === 'work_order_create' ||
        (z.uuid().safeParse(raw.id).success &&
          Number.isInteger(raw.version) &&
          Number(raw.version) > 0)) &&
      Object.entries(raw).every(
        ([k, value]) =>
          k === 'version' ||
          (typeof value === 'string' && value.length <= 32768),
      ) &&
      new TextEncoder().encode(JSON.stringify(v)).length <= 131072
    );
  });
const legacyRequestInput = z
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
const legacyHandoverCreationInput = z
  .object({
    section: z.literal('operation_create'),
    projectId: z.uuid(),
    values: z
      .object({
        action: z.literal('handover_create'),
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyHandoverRecordInput = z
  .object({
    section: z.literal('operation_handover'),
    projectId: z.uuid(),
    values: z
      .object({
        action: z.enum(['handover_save', 'handover_approve']),
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyPlanInput = z
  .object({
    section: z.literal('operations'),
    projectId: z.uuid().optional(),
    values: z
      .object({
        action: operationPlanActionSchema,
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyStructureInput = z
  .object({
    section: z.enum(['operation_create', 'operations']),
    projectId: z.uuid().optional(),
    values: z
      .object({
        action: operationStructureActionSchema,
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyInspectionInput = z
  .object({
    section: z.enum(['operation_create', 'operations']),
    projectId: operationInspectionUuidSchema.optional(),
    values: z
      .object({
        action: operationInspectionActionSchema,
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyStockInput = z
  .object({
    section: z.literal('operations'),
    projectId: operationStockUuidSchema.nullable().optional(),
    values: z
      .object({
        action: operationStockActionSchema,
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacySnagInput = z
  .object({
    section: z.literal('operations'),
    projectId: operationSnagUuidSchema.optional(),
    values: z
      .object({
        action: z.enum([
          'snag_assign',
          'snag_in_progress',
          'snag_ready_for_review',
          'snag_verified',
          'snag_closed',
          'snag_reopened',
        ]),
        input: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
const legacyInput = z.union([
  legacyWorkOrderInput,
  legacySnagInput,
  legacyStockInput,
  legacyInspectionInput,
  legacyStructureInput,
  legacyPlanInput,
  legacyRequestInput,
  legacyHandoverCreationInput,
  legacyHandoverRecordInput,
]);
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
    target: target.nullable(),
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

function inspectionIdentity(
  ref: Extract<ProtectedOriginalRef, { family: 'operation_inspection' }>,
) {
  return operationInspectionIdentitySchema.parse({
    operation: ref.operation,
    projectId: ref.projectId,
    mode: ref.mode,
    recordId: ref.recordId,
  });
}
async function verifyInspectionReceipt(
  ref: ProtectedOriginalRef,
  item: z.infer<typeof record>,
) {
  if (ref.family !== 'operation_inspection' || !item.receipt) return;
  const identity = inspectionIdentity(ref),
    raw = parseOperationInspectionRaw(identity.operation, item.values);
  if (!raw || !item.submissionId) throw Error(protectedOriginalUnavailable);
  const prepared = operationInspectionSubmission(
    identity,
    raw,
    item.review ? operationInspectionReviewSchema.parse(item.review) : null,
  );
  if (
    !(await operationInspectionReceiptMatches(
      item.receipt,
      prepared.command,
      item.submissionId,
      prepared.source,
    ))
  )
    throw Error(protectedOriginalUnavailable);
}

function snagIdentity(
  ref: Extract<ProtectedOriginalRef, { family: 'operation_snag' }>,
) {
  return operationSnagIdentitySchema.parse({
    operation: ref.operation,
    projectId: ref.projectId,
    mode: ref.mode,
    recordId: ref.recordId,
  });
}
async function verifySnagReceipt(
  ref: ProtectedOriginalRef,
  item: z.infer<typeof record>,
) {
  if (ref.family !== 'operation_snag' || !item.receipt) return;
  const identity = snagIdentity(ref),
    raw = parseOperationSnagRaw(identity.operation, item.values);
  if (!raw || !item.submissionId) throw Error(protectedOriginalUnavailable);
  const prepared = operationSnagSubmission(
    identity,
    raw,
    item.review ? operationSnagReviewSchema.parse(item.review) : null,
  );
  if (
    !(await operationSnagReceiptMatches(
      item.receipt,
      prepared.command,
      item.submissionId,
      prepared.source,
    ))
  )
    throw Error(protectedOriginalUnavailable);
}

function stockIdentity(
  ref: Extract<ProtectedOriginalRef, { family: 'operation_stock' }>,
) {
  return operationStockIdentitySchema.parse({
    operation: ref.operation,
    projectId: ref.projectId,
    mode: ref.mode,
    recordId: ref.recordId,
  });
}
async function verifyStockReceipt(
  ref: ProtectedOriginalRef,
  item: z.infer<typeof record>,
) {
  if (ref.family !== 'operation_stock' || !item.receipt) return;
  const identity = stockIdentity(ref),
    raw = parseOperationStockForm(identity.operation, item.values);
  if (!raw || !item.submissionId) throw Error(protectedOriginalUnavailable);
  const prepared = operationStockSubmission(
    identity,
    raw,
    item.review ? operationStockReviewSchema.parse(item.review) : null,
  );
  if (
    !(await operationStockReceiptMatches(
      item.receipt,
      prepared.command,
      item.submissionId,
      prepared.source,
    ))
  )
    throw Error(protectedOriginalUnavailable);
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
  if (
    !['operation_inspection', 'operation_stock', 'operation_snag'].includes(
      ref.family,
    ) &&
    item.review !== undefined
  )
    return false;
  if (ref.family === 'legacy_stock_record') {
    const parsed = legacyStockInput.safeParse(item.legacyInput);
    if (!parsed.success) return false;
    const raw = parsed.data,
      project = raw.values.input.project_id,
      canonicalProject =
        typeof project === 'string' &&
        operationStockUuidSchema.safeParse(project.toLowerCase()).success
          ? project.toLowerCase()
          : null,
      commandKey = raw.values.input.idempotency_key;
    return (
      ['draft', 'pending', 'sending', 'review', 'done'].includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      item.legacyAcknowledgment !== undefined &&
      item.source === undefined &&
      item.templates === undefined &&
      item.managers === undefined &&
      typeof commandKey === 'string' &&
      operationStockUuidSchema.safeParse(commandKey.toLowerCase()).success &&
      (raw.projectId === undefined || raw.projectId === ref.projectId) &&
      (ref.projectId === null
        ? (project === undefined || project === null) &&
          (OPERATION_STOCK_COMPANY_ACTIONS as readonly string[]).includes(
            raw.values.action,
          )
        : canonicalProject === ref.projectId)
    );
  }
  if (ref.family === 'operation_stock') {
    if (
      item.review === undefined ||
      item.source === undefined ||
      item.templates !== undefined ||
      item.managers !== undefined ||
      item.attachments !== null ||
      item.legacyInput !== undefined ||
      item.legacyAcknowledgment !== undefined ||
      item.canRestore !== undefined ||
      item.canRequeue !== undefined ||
      operationStockBytes(item) > OPERATION_STOCK_MAX_RETAINED_BYTES
    )
      return false;
    if (state === 'history')
      return (
        item.target === null &&
        item.values === null &&
        item.source === null &&
        item.review === null &&
        item.submissionId === null &&
        item.receipt === null
      );
    const identity = stockIdentity(ref),
      raw = parseOperationStockForm(identity.operation, item.values),
      review =
        item.review === null
          ? null
          : operationStockReviewSchema.safeParse(item.review);
    if (
      !raw ||
      (review &&
        (!review.success ||
          review.data.operation !== identity.operation ||
          review.data.projectId !== identity.projectId))
    )
      return false;
    let prepared: ReturnType<typeof operationStockSubmission> | null = null;
    try {
      prepared = operationStockSubmission(
        identity,
        raw,
        review?.success ? review.data : null,
      );
    } catch {
      /* Unfinished exact raw preparation remains readable. */
    }
    if (
      !exact(item.target, prepared?.command.target ?? null) ||
      !exact(item.source, prepared?.source ?? null)
    )
      return false;
    if (state === 'draft')
      return item.submissionId === null && item.receipt === null;
    if (state === 'cancelled')
      return item.receipt === null && (!item.submissionId || !!prepared);
    if (!prepared || !item.submissionId) return false;
    if (state !== 'done') return item.receipt === null;
    const result = operationStockReceiptSchema.safeParse(item.receipt);
    return (
      result.success &&
      result.data.submissionId === item.submissionId &&
      result.data.operation === identity.operation &&
      result.data.projectId === identity.projectId &&
      exact(result.data.target, prepared.command.target) &&
      exact(result.data.values, raw)
    );
  }
  if (
    ref.family === 'legacy_inspection_creation' ||
    ref.family === 'legacy_inspection_record'
  ) {
    const input = legacyInspectionInput.safeParse(item.legacyInput);
    if (!input.success) return false;
    const raw = input.data,
      project = raw.values.input.project_id,
      absentProject =
        project === undefined ||
        (raw.values.action === 'inspection_create' && project === null),
      canonicalProject =
        typeof project === 'string' &&
        operationInspectionUuidSchema.safeParse(project.toLowerCase()).success
          ? project.toLowerCase()
          : null,
      recordId = raw.values.input.id,
      provenRecord =
        ref.family === 'legacy_inspection_record' &&
        raw.projectId === undefined &&
        project === undefined &&
        ['inspection_save', 'inspection_approve'].includes(raw.values.action) &&
        typeof recordId === 'string' &&
        operationInspectionUuidSchema.safeParse(recordId.toLowerCase()).success;
    return (
      ['draft', 'pending', 'sending', 'review', 'done'].includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      item.legacyAcknowledgment !== undefined &&
      item.source === undefined &&
      item.templates === undefined &&
      item.managers === undefined &&
      (raw.projectId === ref.projectId ||
        (raw.projectId === undefined && canonicalProject === ref.projectId) ||
        provenRecord) &&
      (absentProject || canonicalProject === ref.projectId) &&
      (ref.family === 'legacy_inspection_creation'
        ? raw.section === 'operation_create' &&
          raw.values.action === 'inspection_create'
        : raw.section === 'operations')
    );
  }
  if (ref.family === 'operation_inspection') {
    if (
      item.review === undefined ||
      item.source === undefined ||
      item.templates !== undefined ||
      item.managers !== undefined ||
      item.attachments !== null ||
      item.legacyInput !== undefined ||
      item.legacyAcknowledgment !== undefined ||
      item.canRestore !== undefined ||
      item.canRequeue !== undefined ||
      operationInspectionBytes(item) > OPERATION_INSPECTION_MAX_RETAINED_BYTES
    )
      return false;
    if (state === 'history')
      return (
        item.target === null &&
        item.values === null &&
        item.source === null &&
        item.review === null &&
        item.submissionId === null &&
        item.receipt === null
      );
    const identity = inspectionIdentity(ref);
    if (
      item.review !== null &&
      !operationInspectionReviewSchema.safeParse(item.review).success
    )
      return false;
    const review =
      item.review === null
        ? null
        : operationInspectionReviewSchema.parse(item.review);
    const raw = parseOperationInspectionRaw(identity.operation, item.values);
    if (
      !raw ||
      (item.review &&
        (review!.operation !== identity.operation ||
          review!.projectId !== identity.projectId ||
          (review!.operation !== 'inspection_create' &&
            !operationInspectionTargetBelongs(identity, review!.target))))
    )
      return false;
    let prepared: ReturnType<typeof operationInspectionSubmission> | null =
      null;
    try {
      prepared = operationInspectionSubmission(identity, raw, review);
    } catch {
      /* Unfinished raw preparation remains readable. */
    }
    if (
      !exact(item.target, prepared?.command.target ?? null) ||
      !exact(item.source, prepared?.source ?? null)
    )
      return false;
    if (state === 'draft')
      return item.submissionId === null && item.receipt === null;
    if (state === 'cancelled')
      return item.receipt === null && (!item.submissionId || !!prepared);
    if (!prepared || !item.submissionId) return false;
    if (state !== 'done') return item.receipt === null;
    const result = operationInspectionReceiptSchema.safeParse(item.receipt);
    return (
      result.success &&
      result.data.submissionId === item.submissionId &&
      result.data.operation === identity.operation &&
      result.data.projectId === identity.projectId &&
      exact(result.data.target, prepared.command.target) &&
      exact(result.data.values, raw)
    );
  }
  if (ref.family === 'legacy_snag_record') {
    const input = legacySnagInput.safeParse(item.legacyInput);
    if (!input.success) return false;
    const raw = input.data,
      project = raw.values.input.project_id,
      recordId = raw.values.input.id;
    const canonicalProject =
      typeof project === 'string' &&
      operationSnagUuidSchema.safeParse(project.toLowerCase()).success
        ? project.toLowerCase()
        : null;
    // An id-only original is scoped by the native retained row index. The raw
    // envelope is never rewritten to invent a project or replacement receipt.
    const provenRecord =
      typeof recordId === 'string' &&
      operationSnagUuidSchema.safeParse(recordId.toLowerCase()).success;
    return (
      ['draft', 'pending', 'sending', 'review', 'done'].includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      item.legacyAcknowledgment !== undefined &&
      item.source === undefined &&
      item.templates === undefined &&
      item.managers === undefined &&
      provenRecord &&
      (raw.projectId === undefined || raw.projectId === ref.projectId) &&
      (project === undefined || canonicalProject === ref.projectId)
    );
  }
  if (ref.family === 'operation_snag') {
    if (
      item.review === undefined ||
      item.source === undefined ||
      item.templates !== undefined ||
      item.managers !== undefined ||
      item.attachments !== null ||
      item.legacyInput !== undefined ||
      item.legacyAcknowledgment !== undefined ||
      item.canRestore !== undefined ||
      item.canRequeue !== undefined ||
      operationSnagBytes(item) > OPERATION_SNAG_MAX_RETAINED_BYTES
    )
      return false;
    if (state === 'history')
      return (
        item.target === null &&
        item.values === null &&
        item.source === null &&
        item.review === null &&
        item.submissionId === null &&
        item.receipt === null
      );
    const identity = snagIdentity(ref);
    if (
      item.review !== null &&
      !operationSnagReviewSchema.safeParse(item.review).success
    )
      return false;
    const review =
      item.review === null
        ? null
        : operationSnagReviewSchema.parse(item.review);
    const raw = parseOperationSnagRaw(identity.operation, item.values);
    if (
      !raw ||
      (review !== null && !operationSnagReviewBelongs(identity, review))
    )
      return false;
    let prepared: ReturnType<typeof operationSnagSubmission> | null = null;
    try {
      prepared = operationSnagSubmission(identity, raw, review);
    } catch {
      /* Unfinished raw preparation remains readable. */
    }
    if (
      !exact(item.target, prepared?.command.target ?? null) ||
      !exact(item.source, prepared?.source ?? null)
    )
      return false;
    if (state === 'draft')
      return item.submissionId === null && item.receipt === null;
    if (state === 'cancelled')
      return item.receipt === null && (!item.submissionId || !!prepared);
    if (!prepared || !item.submissionId) return false;
    if (state !== 'done') return item.receipt === null;
    const result = operationSnagReceiptSchema.safeParse(item.receipt);
    return (
      result.success &&
      result.data.submissionId === item.submissionId &&
      result.data.operation === identity.operation &&
      result.data.projectId === identity.projectId &&
      exact(result.data.target, prepared.command.target) &&
      exact(result.data.values, raw)
    );
  }
  if (
    ref.family === 'legacy_structure_creation' ||
    ref.family === 'legacy_structure_record'
  ) {
    const input = legacyStructureInput.safeParse(item.legacyInput);
    if (!input.success) return false;
    const raw = input.data,
      project = raw.values.input.project_id;
    return (
      ['draft', 'pending', 'sending', 'review', 'done'].includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      item.legacyAcknowledgment !== undefined &&
      item.source === undefined &&
      item.templates === undefined &&
      item.managers === undefined &&
      operationStructureEntity(raw.values.action) === ref.entity &&
      (raw.projectId === ref.projectId ||
        (raw.projectId === undefined && project === ref.projectId)) &&
      (project === undefined || project === ref.projectId) &&
      (ref.family === 'legacy_structure_creation'
        ? raw.section === 'operation_create' &&
          raw.values.action.startsWith('save_')
        : raw.section === 'operations')
    );
  }
  if (ref.family === 'legacy_work_order_record')
    return (
      ['draft', 'pending', 'sending', 'review', 'done'].includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      item.legacyAcknowledgment !== undefined &&
      item.source === undefined &&
      item.choices === undefined &&
      item.templates === undefined &&
      item.managers === undefined &&
      legacyWorkOrderInput.safeParse(item.legacyInput).success &&
      item.legacyInput?.projectId === ref.projectId
    );
  if (isLegacyProtectedOriginal(ref))
    return (
      (ref.family === 'legacy_request_creation'
        ? ['pending', 'sending', 'review', 'done']
        : ['draft', 'pending', 'sending', 'review', 'done']
      ).includes(state) &&
      item.target === null &&
      item.values === null &&
      item.submissionId === ref.key &&
      item.receipt === null &&
      item.attachments === null &&
      item.canRestore === false &&
      item.canRequeue === false &&
      (item.legacyInput?.projectId === ref.projectId ||
        ((ref.family === 'legacy_plan_creation' ||
          ref.family === 'legacy_plan_record') &&
          item.legacyInput?.projectId === undefined)) &&
      (ref.family === 'legacy_request_creation'
        ? legacyRequestInput
        : ref.family === 'legacy_handover_creation'
          ? legacyHandoverCreationInput
          : ref.family === 'legacy_handover_record'
            ? legacyHandoverRecordInput
            : legacyPlanInput
      ).safeParse(item.legacyInput).success &&
      (ref.family === 'legacy_plan_creation'
        ? item.legacyInput?.values.action === 'plan_create'
        : ref.family === 'legacy_plan_record'
          ? [
              'plan_revise',
              'plan_refresh',
              'plan_approve',
              'plan_status',
            ].includes(item.legacyInput?.values.action ?? '')
          : true) &&
      item.legacyAcknowledgment !== undefined &&
      item.source === undefined &&
      item.templates === undefined &&
      item.managers === undefined
    );
  if (
    item.canRestore !== undefined ||
    item.canRequeue !== undefined ||
    item.legacyInput !== undefined ||
    item.legacyAcknowledgment !== undefined
  )
    return false;
  if (ref.family !== 'operation_work_order' && item.choices !== undefined)
    return false;
  if (ref.family === 'operation_work_order') {
    if (
      item.source === undefined ||
      item.choices === undefined ||
      item.templates !== undefined ||
      item.managers !== undefined
    )
      return false;
    if (state === 'history') {
      if (
        item.source !== null ||
        Object.values(item.choices).some((a) => a.length)
      )
        return false;
    } else {
      const source = operationWorkOrderSourceSchema.safeParse(item.source);
      if (
        !source.success ||
        !exact(source.data.target, item.target) ||
        (source.data.record && source.data.record.project_id !== ref.projectId)
      )
        return false;
    }
  } else if (ref.family === 'operation_structure') {
    if (
      item.source === undefined ||
      item.templates !== undefined ||
      item.managers !== undefined
    )
      return false;
    if (state === 'history') {
      if (item.source !== null) return false;
    } else {
      const source = operationStructureOriginalSourceSchema.safeParse(
          item.source,
        ),
        target = operationStructureTargetSchema.safeParse(item.target);
      if (
        !source.success ||
        !target.success ||
        !operationStructureTargetBelongs(ref, target.data) ||
        !operationStructureOriginalSourceBelongs(
          source.data,
          target.data,
          ref.projectId,
          ref.operation,
        )
      )
        return false;
    }
  } else if (ref.family === 'operation_handover') {
    if (
      item.source === undefined ||
      item.templates === undefined ||
      item.managers !== undefined
    )
      return false;
    if (state === 'history') {
      if (item.source !== null || item.templates.length !== 0) return false;
    } else if (
      !operationHandoverSourceSchema.safeParse(item.source).success ||
      !item.target ||
      !operationHandoverTargetSchema.safeParse(item.target).success ||
      !sameOperationHandoverTarget(
        operationHandoverSourceSchema.parse(item.source).target,
        operationHandoverTargetSchema.parse(item.target),
      ) ||
      (ref.operation !== 'handover_create' && item.templates.length !== 0)
    )
      return false;
  } else if (ref.family === 'operation_plan') {
    if (
      item.source === undefined ||
      item.managers === undefined ||
      item.templates !== undefined
    )
      return false;
    if (state === 'history') {
      if (item.source !== null || item.managers.length !== 0) return false;
    } else {
      const source = operationPlanSourceSchema.safeParse(item.source),
        target = operationPlanTargetSchema.safeParse(item.target);
      if (
        !source.success ||
        !target.success ||
        !sameOperationPlanTarget(source.data.target, target.data) ||
        (source.data.plan !== null &&
          source.data.plan.project_id !== ref.projectId) ||
        (ref.operation !== 'plan_create' && item.managers.length !== 0)
      )
        return false;
    }
  } else if (
    item.source !== undefined ||
    item.templates !== undefined ||
    item.managers !== undefined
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
      (!companySettingsOriginal(ref.organizationId, t.data, v.data) ||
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
      !projectMaterialTransitionOriginal(ref.projectId, t.data, v.data)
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
  if (ref.family === 'operation_work_order') {
    const original = operationWorkOrderOriginalSchema.safeParse({
      operation: ref.operation,
      projectId: ref.projectId,
      target: item.target,
      values: item.values,
    });
    if (
      !original.success ||
      !operationWorkOrderTargetBelongs(ref, original.data.target) ||
      (state !== 'draft' && !item.submissionId)
    )
      return false;
    const command = operationWorkOrderCommand(
      ref.operation,
      ref.projectId,
      original.data.target,
      original.data.values,
      operationWorkOrderSourceSchema.parse(item.source),
      operationWorkOrderChoicesSchema.parse(item.choices),
    );
    if (item.submissionId && !command) return false;
    return (
      !item.receipt ||
      Boolean(
        command &&
        item.submissionId &&
        operationWorkOrderReceiptMatches(
          item.receipt,
          command,
          item.submissionId,
          operationWorkOrderSourceSchema.parse(item.source),
        ),
      )
    );
  }
  if (ref.family === 'operation_handover') {
    const source = operationHandoverSourceSchema.safeParse(item.source);
    const original = operationHandoverOriginalSchema.safeParse({
      operation: ref.operation,
      projectId: ref.projectId,
      target: item.target,
      values: item.values,
    });
    if (
      !original.success ||
      !source.success ||
      !item.templates ||
      !operationHandoverTargetBelongs(ref, original.data.target) ||
      (state !== 'draft' && !item.submissionId)
    )
      return false;
    const command = operationHandoverCommand(
      ref.operation,
      ref.projectId,
      original.data.target,
      original.data.values,
      source.data,
      item.templates,
    );
    if (item.submissionId && !command) return false;
    if (!item.receipt) return true;
    return Boolean(
      command &&
      item.submissionId &&
      operationHandoverReceiptMatches(
        item.receipt,
        command,
        item.submissionId,
      ) &&
      (ref.operation === 'handover_approve' ||
        operationHandoverReceiptSchema.parse(item.receipt).result.planStatus ===
          source.data.planStatus),
    );
  }
  if (ref.family === 'operation_plan') {
    const original = operationPlanOriginalSchema.safeParse({
        operation: ref.operation,
        projectId: ref.projectId,
        target: item.target,
        values: item.values,
      }),
      source = operationPlanSourceSchema.safeParse(item.source);
    if (
      !original.success ||
      !source.success ||
      !item.managers ||
      !operationPlanTargetBelongs(ref, original.data.target) ||
      (state !== 'draft' && !item.submissionId)
    )
      return false;
    const command = operationPlanCommand(
      ref.operation,
      ref.projectId,
      original.data.target,
      original.data.values,
      source.data,
      item.managers,
    );
    if (item.submissionId && !command) return false;
    if (!item.receipt) return true;
    return Boolean(
      command &&
      item.submissionId &&
      operationPlanReceiptMatches(item.receipt, command, item.submissionId) &&
      operationPlanReceiptSourceMatches(
        operationPlanReceiptSchema.parse(item.receipt),
        source.data,
      ),
    );
  }
  if (ref.family === 'operation_structure') {
    const original = operationStructureOriginalSchema.safeParse({
      operation: ref.operation,
      projectId: ref.projectId,
      target: item.target,
      values: item.values,
    });
    const source = operationStructureOriginalSourceSchema.safeParse(
      item.source,
    );
    if (
      !original.success ||
      !source.success ||
      !operationStructureTargetBelongs(ref, original.data.target) ||
      !operationStructureOriginalSourceBelongs(
        source.data,
        original.data.target,
        ref.projectId,
        ref.operation,
      )
    )
      return false;
    const command = operationStructureCommand(
      ref.operation,
      ref.projectId,
      original.data.target,
      original.data.values,
    );
    if (item.submissionId && !command) return false;
    return (
      !item.receipt ||
      !!(
        command &&
        item.submissionId &&
        operationStructureReceiptMatches(
          item.receipt,
          command,
          item.submissionId,
          source.data,
        )
      )
    );
  }
  if (!projectProcurementTargetBelongs(ref, item.target)) return false;
  try {
    const v = parseProjectProcurementForm(ref.operation, item.values),
      t = parseProjectProcurementTarget(ref.operation, item.target);
    if (item.submissionId && !projectProcurementOriginal(ref, t, v))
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
        (isLegacyProtectedOriginal(item.ref) &&
          (item.hasHistory ||
            !(
              item.ref.family === 'legacy_request_creation'
                ? ['pending', 'sending', 'review', 'done']
                : ['draft', 'pending', 'sending', 'review', 'done']
            ).includes(item.status))),
    )
  )
    throw Error(protectedOriginalUnavailable);
  return p.data.saved;
}
function decodeProtectedOriginalViewShape(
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
    (isLegacyProtectedOriginal(p.data.ref) &&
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
function decodeProtectedOriginalHistoryShape(
  reply: unknown,
  ref: ProtectedOriginalRef,
): ProtectedOriginalHistoryPage {
  const p = historySchema.safeParse(reply);
  if (
    !p.success ||
    protectedOriginalRefKey(p.data.ref) !== protectedOriginalRefKey(ref) ||
    new Set(p.data.history.items.map((item) => item.id)).size !==
      p.data.history.items.length ||
    (isLegacyProtectedOriginal(ref) &&
      (p.data.history.items.length !== 0 ||
        p.data.history.nextCursor !== null)) ||
    p.data.history.items.some((item) => !validOriginal(ref, item, item.status))
  )
    throw Error(protectedOriginalUnavailable);
  return p.data.history;
}
/** Completed originals with witnesses require asynchronous exact receipt verification. */
export function decodeProtectedOriginalView(
  reply: unknown,
  ref: ProtectedOriginalRef,
  receiptRequest = false,
): ProtectedOriginalView {
  const view = decodeProtectedOriginalViewShape(reply, ref, receiptRequest);
  if (
    ['operation_inspection', 'operation_stock', 'operation_snag'].includes(
      ref.family,
    ) &&
    view.receipt
  )
    throw Error(protectedOriginalUnavailable);
  return view;
}
export async function decodeProtectedOriginalViewVerified(
  reply: unknown,
  ref: ProtectedOriginalRef,
  receiptRequest = false,
): Promise<ProtectedOriginalView> {
  const view = decodeProtectedOriginalViewShape(reply, ref, receiptRequest);
  await verifyInspectionReceipt(ref, view);
  await verifyStockReceipt(ref, view);
  await verifySnagReceipt(ref, view);
  return view;
}
export function decodeProtectedOriginalHistory(
  reply: unknown,
  ref: ProtectedOriginalRef,
): ProtectedOriginalHistoryPage {
  const page = decodeProtectedOriginalHistoryShape(reply, ref);
  if (
    ['operation_inspection', 'operation_stock', 'operation_snag'].includes(
      ref.family,
    ) &&
    page.items.some((item) => item.receipt)
  )
    throw Error(protectedOriginalUnavailable);
  return page;
}
export async function decodeProtectedOriginalHistoryVerified(
  reply: unknown,
  ref: ProtectedOriginalRef,
): Promise<ProtectedOriginalHistoryPage> {
  const page = decodeProtectedOriginalHistoryShape(reply, ref);
  for (const item of page.items) {
    await verifyInspectionReceipt(ref, item);
    await verifyStockReceipt(ref, item);
    await verifySnagReceipt(ref, item);
  }
  return page;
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
    exact(before.source ?? null, after.source ?? null) &&
    exact(before.review ?? null, after.review ?? null) &&
    exact(before.templates ?? null, after.templates ?? null) &&
    exact(before.managers ?? null, after.managers ?? null) &&
    exact(before.choices ?? null, after.choices ?? null) &&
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
  if (r.family === 'operation_snag')
    return operationSnagCurrentLink(snagIdentity(r));
  if (r.family === 'legacy_snag_record')
    return '/dashboard/operations/project_snags?project=' + r.projectId;
  if (r.family === 'operation_stock')
    return operationStockCurrentLink(stockIdentity(r));
  if (r.family === 'legacy_stock_record')
    return r.projectId === null
      ? '/dashboard/operations/command/stock_transfer?scope=company'
      : '/dashboard/operations/stock?project=' + r.projectId;
  if (r.family === 'operation_inspection')
    return operationInspectionCurrentLink(inspectionIdentity(r));
  if (
    r.family === 'legacy_inspection_creation' ||
    r.family === 'legacy_inspection_record'
  )
    return (
      '/dashboard/operations/command/inspection_create?project=' + r.projectId
    );
  if (r.family === 'operation_structure')
    return operationStructureCurrentLink({
      operation: r.operation,
      projectId: r.projectId,
      planId: r.planId,
      mode: r.mode,
      recordId: r.recordId,
    });
  if (
    r.family === 'legacy_structure_creation' ||
    r.family === 'legacy_structure_record'
  )
    return (
      '/dashboard/operations/command/save_' +
      r.entity +
      '?project=' +
      r.projectId
    );
  if (r.family === 'legacy_plan_creation' || r.family === 'legacy_plan_record')
    return '/dashboard/operations/command/plan_create?project=' + r.projectId;
  if (r.family === 'operation_plan')
    return operationPlanLink(r.operation, r.projectId, r.recordId);
  if (
    r.family === 'legacy_handover_creation' ||
    r.family === 'legacy_handover_record'
  )
    return (
      '/dashboard/operations/command/handover_create?project=' + r.projectId
    );
  if (r.family === 'operation_handover')
    return operationHandoverLink(r.operation, r.projectId, r.recordId);
  if (r.family === 'legacy_work_order_record')
    return operationWorkOrderLink('work_order_create', r.projectId, null);
  if (r.family === 'legacy_request_creation')
    return operationRequestLink('request_create', r.projectId, null);
  if (r.family === 'operation_request')
    return operationRequestLink(
      r.operation,
      r.projectId,
      r.operation === 'request_create' ? null : r.recordId,
    );
  if (r.family === 'operation_work_order')
    return operationWorkOrderLink(
      r.operation,
      r.projectId,
      r.operation === 'work_order_create' ? null : r.recordId,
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
