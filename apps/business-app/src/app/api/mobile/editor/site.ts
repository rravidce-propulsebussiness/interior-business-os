import { z } from 'zod';
import {
  saveProjectSite,
  uploadProjectSiteMedia,
} from '../../../dashboard/projects/[id]/site/actions';
import { prepareAgreementFromProjectQuote } from '../../../dashboard/projects/project-agreement-actions';
import {
  saveProjectSiteSurvey,
  prepareProjectAdvanceInvoice,
} from '../../../dashboard/projects/project-next-actions';
import {
  lookupProjectItemScheduleReceipt,
  saveProjectItemSchedule,
} from '../../../dashboard/projects/[id]/site/stage-schedule-actions';
import {
  recordCuringRound,
  createCuringPlan,
  lookupProjectCuringReceipt,
} from '../../../dashboard/projects/[id]/site/curing-actions';
import {
  saveProjectStageItem,
  passProjectStageChecks,
  recordHomeownerDirectSupplierCashPayment,
} from '../../../dashboard/projects/[id]/site/stage-checklist-actions';
import {
  updateWorkItem,
  requestWorkItemMaterials,
  lookupProjectWorkItemMaterialReceipt,
} from '../../../dashboard/projects/[id]/site/work-item-actions';
import { submitProjectDrawing } from '../../../dashboard/projects/project-design-actions';
import {
  saveSignedAgreement,
  createAgreementException,
  lookupProjectAgreementReceipt,
  waiveProjectAdvance,
} from '../../../dashboard/projects/[id]/site/agreement-actions';
import {
  saveMaterialDelivery,
  saveMaterialOrderAmount,
  saveMaterialOrderPermission,
} from '../../../dashboard/projects/[id]/site/material-delivery-actions';
import {
  deactivateConstructionRole,
  assignConstructionRole,
  lookupProjectRoleReceipt,
  syncConstructionFromProjectAgreement,
} from '../../../dashboard/projects/[id]/site/construction-actions';
import { linkSavedQuotationToProject } from '../../../dashboard/projects/project-quotation-link-action';

const fields = {
  gate_add: ['kind', 'description', 'notes'],
  upload: ['category', 'caption'],
  survey: ['kind', 'details'],
  schedule: ['planned_start', 'planned_finish', 'note'],
  curing: ['plan_id', 'round_at', 'remarks'],
  plan: [
    'stage_id',
    'activity_index',
    'title',
    'spec_reference',
    'starts_on',
    'ends_on',
    'round_times',
    'grace_minutes',
  ],
  drawing: ['kind', 'reference', 'notes'],
  materials: ['items'],
  work: [
    'action',
    'note',
    'measurements',
    'photo_id',
    'user_id',
    'crew',
    'reason',
    'change_order_id',
    'title',
  ],
  checklist: ['decision', 'photo_id', 'note'],
  checks: [
    'items',
    'finish',
    'shared_photo_id',
    'batch_note',
    'confirm_shared',
  ],
  delivery: [
    'material_id',
    'action_type',
    'reference',
    'order_amount',
    'received_quantity',
    'delivery_date',
    'delivery_window',
  ],
  order_amount: ['material_id', 'order_amount'],
  material_permission: ['user_id', 'allowed'],
  cash: ['material_id', 'supplier', 'amount', 'paid_date', 'reference', 'note'],
  agreement: ['media_id', 'note'],
  prepare: [],
  exception: ['reason', 'reference', 'media_id'],
  sync_stages: [],
  advance: ['percent'],
  remove_role: [],
  role: ['user_id', 'role'],
  initialize: [],
  design_decide: ['id', 'decision', 'note'],
  client_approve: ['evidence'],
  execution_start: [],
  check_update: ['id', 'status', 'notes'],
  material_update: [
    'id',
    'source',
    'vendor_reference',
    'status',
    'decision_note',
  ],
  link: [],
  waiver: ['choice', 'note'],
} satisfies Record<string, string[]>;
const command = z
  .object({
    operation: z.enum(Object.keys(fields) as (keyof typeof fields)[]),
    projectId: z.uuid(),
    values: z.record(z.string(), z.string().max(64000)),
    target: z.record(z.string(), z.unknown()),
  })
  .strict();
const materialPermission = z
  .object({ user_id: z.uuid(), allowed: z.enum(['true', 'false']) })
  .strict();
const item = z.object({
  stageId: z.uuid(),
  index: z.number().int().nonnegative(),
});
const work = item.extend({ title: z.string().min(1).max(500) });
const schedule = z
  .object({
    stageId: z.uuid(),
    kind: z.enum(['work', 'material', 'check', 'test', 'qc']),
    index: z.number().int().min(0).max(49),
    title: z.string().trim().min(2).max(180),
    version: z.number().int().min(0).max(2147483646),
  })
  .strict();
const check = work.extend({ kind: z.enum(['work', 'check']) });
const receiptDelivery = z
  .object({
    submissionId: z.uuid(),
    receiptOnly: z.literal(true).optional(),
  })
  .strict();
export async function deliverSite(
  input: unknown,
  file: File | null,
  delivery?: z.input<typeof receiptDelivery>,
) {
  const parsed = command.safeParse(input);
  const invalid = {
    ok: false,
    message: 'Check the site entry and its attachment.',
  };
  if (!parsed.success) return invalid;
  const { projectId, operation, values, target } = parsed.data;
  const form = new FormData();
  const keys: string[] = fields[operation];
  for (const [key, value] of Object.entries(values)) {
    if (!keys.includes(key)) return invalid;
    form.set(key, value);
  }
  if (file) {
    if (
      ![
        'upload',
        'curing',
        'drawing',
        'work',
        'checklist',
        'checks',
        'agreement',
        'exception',
      ].includes(operation)
    )
      return invalid;
    form.set('file', file);
  }
  // Keep server-side organization, membership, approval and version checks in
  // the same actions as the live forms. No caller-supplied function or URL.
  async function run() {
    switch (operation) {
      case 'upload':
        return uploadProjectSiteMedia(projectId, form);
      case 'survey':
        return saveProjectSiteSurvey(projectId, form);
      case 'curing':
        return recordCuringRound(projectId, form);
      case 'plan':
        return createCuringPlan(projectId, form);
      case 'drawing':
        return submitProjectDrawing(projectId, form);
      case 'work':
        return updateWorkItem({ ...work.parse(target), projectId }, form);
      case 'materials':
        return requestWorkItemMaterials(
          { ...item.parse(target), projectId },
          form,
        );
      case 'checklist':
        return saveProjectStageItem(
          { ...check.parse(target), projectId },
          form,
        );
      case 'checks':
        return passProjectStageChecks(
          projectId,
          z.uuid().parse(target.stageId),
          form,
        );
      case 'exception':
        return createAgreementException(
          projectId,
          z.uuid().parse(target.contractId),
          form,
        );
      case 'prepare':
        return prepareAgreementFromProjectQuote(
          projectId,
          z.uuid().parse(target.revisionId),
        );
      case 'advance':
        return prepareProjectAdvanceInvoice(projectId, form);
      case 'sync_stages':
        return syncConstructionFromProjectAgreement(projectId);
      case 'agreement':
        return saveSignedAgreement(
          projectId,
          z.uuid().parse(target.contractId),
          form,
        );
      case 'delivery':
        return saveMaterialDelivery(projectId, form);
      case 'order_amount':
        return saveMaterialOrderAmount(projectId, form);
      case 'material_permission':
        materialPermission.parse(values);
        if (Object.keys(target).length)
          return { saved: false, message: invalid.message };
        return saveMaterialOrderPermission(projectId, form);
      case 'cash':
        return recordHomeownerDirectSupplierCashPayment(projectId, form);
      case 'remove_role':
        return deactivateConstructionRole(
          projectId,
          z.uuid().parse(target.id),
          z.number().int().positive().parse(target.version),
        );
      case 'role':
        return assignConstructionRole(projectId, form);
      case 'link':
        return linkSavedQuotationToProject({
          projectId,
          quotationId: z.uuid().parse(target.quotationId),
        });
      case 'waiver':
        return waiveProjectAdvance(projectId, form);
      default:
        return saveProjectSite(projectId, operation, form);
    }
  }
  try {
    const receipt =
      delivery === undefined ? undefined : receiptDelivery.parse(delivery);
    if (
      receipt &&
      ![
        'schedule',
        'curing',
        'plan',
        'materials',
        'agreement',
        'exception',
        'role',
        'remove_role',
      ].includes(operation)
    )
      return invalid;
    if (receipt && (operation === 'agreement' || operation === 'exception')) {
      if (receipt.receiptOnly && file) return invalid;
      const contractId = z.uuid().parse(target.contractId);
      const action =
        operation === 'agreement' ? 'record_signed_pdf' : 'owner_exception';
      const parsedInput =
        operation === 'agreement'
          ? {
              media_id: z.uuid().parse(values.media_id),
              note: z.string().trim().min(12).max(3000).parse(values.note),
            }
          : (() => {
              const reason = z
                .string()
                .trim()
                .min(30)
                .max(3000)
                .parse(values.reason);
              let reference = z
                .string()
                .trim()
                .min(8)
                .max(1000)
                .parse(values.reference);
              const existingMediaId = String(values.media_id ?? '').trim();
              if (existingMediaId) {
                reference += ` · Scanned agreement PDF media [${z.uuid().parse(existingMediaId)}]`;
              }
              return { reason, reference };
            })();
      const result = receipt.receiptOnly
        ? await lookupProjectAgreementReceipt(
            projectId,
            contractId,
            action,
            parsedInput,
            receipt.submissionId,
          )
        : operation === 'agreement'
          ? await saveSignedAgreement(
              projectId,
              contractId,
              form,
              receipt.submissionId,
            )
          : await createAgreementException(
              projectId,
              contractId,
              form,
              receipt.submissionId,
            );
      const uploaded =
        'uploaded' in result && typeof result.uploaded === 'boolean'
          ? result.uploaded
          : undefined;
      const mediaId =
        'mediaId' in result && typeof result.mediaId === 'string'
          ? result.mediaId
          : undefined;
      if (result.saved !== true) {
        return {
          ok: false,
          ...(uploaded !== undefined ? { uploaded } : {}),
          ...(mediaId !== undefined ? { mediaId } : {}),
          message: result.message,
        };
      }
      return {
        ok: true,
        operation,
        projectId,
        contractId,
        submissionId: receipt.submissionId,
        ...(result.eventId ? { eventId: result.eventId } : {}),
        ...(uploaded !== undefined ? { uploaded } : {}),
        ...(mediaId !== undefined ? { mediaId } : {}),
        message: result.message,
      };
    }
    if (receipt && (operation === 'role' || operation === 'remove_role')) {
      if (file) return invalid;
      const action = operation === 'role' ? 'role_assign' : 'role_deactivate';
      const result = receipt.receiptOnly
        ? await lookupProjectRoleReceipt(
            projectId,
            action,
            operation === 'role'
              ? {
                  user_id: z.uuid().parse(values.user_id),
                  role: z.string().min(1).max(60).parse(values.role),
                }
              : {
                  id: z.uuid().parse(target.id),
                  version: z.number().int().positive().parse(target.version),
                },
            receipt.submissionId,
          )
        : operation === 'role'
          ? await assignConstructionRole(projectId, form, receipt.submissionId)
          : await deactivateConstructionRole(
              projectId,
              z.uuid().parse(target.id),
              z.number().int().positive().parse(target.version),
              receipt.submissionId,
            );
      if (result.saved !== true) return { ok: false, message: result.message };
      return {
        ok: true,
        operation,
        projectId,
        submissionId: receipt.submissionId,
        ...(result.id ? { id: result.id } : {}),
        message: result.message,
      };
    }
    if (receipt && (operation === 'curing' || operation === 'plan')) {
      if (receipt.receiptOnly && file) return invalid;
      if (operation === 'plan' && file) return invalid;
      const action = operation === 'curing' ? 'round_record' : 'plan_create';
      const parsedInput =
        operation === 'curing'
          ? {
              plan_id: z.uuid().parse(values.plan_id),
              round_at: z.iso.datetime({ offset: true }).parse(values.round_at),
              remarks: z.string().trim().min(3).max(1000).parse(values.remarks),
            }
          : (() => {
              const times = String(values.round_times ?? '')
                .split(/[\s,]+/)
                .filter(Boolean);
              const parsed = z
                .object({
                  stage_id: z.uuid(),
                  activity_index: z.coerce
                    .number()
                    .int()
                    .min(0)
                    .max(1199)
                    .optional(),
                  title: z.string().trim().min(3).max(160),
                  spec_reference: z.string().trim().min(3).max(300),
                  starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                  ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                  grace_minutes: z.coerce.number().int().min(10).max(720),
                  round_times: z
                    .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/))
                    .min(1)
                    .max(12),
                })
                .parse({
                  stage_id: values.stage_id,
                  activity_index: values.activity_index || undefined,
                  title: values.title,
                  spec_reference: values.spec_reference,
                  starts_on: values.starts_on,
                  ends_on: values.ends_on,
                  grace_minutes: values.grace_minutes,
                  round_times: times,
                });
              return { ...parsed, grace_minutes: String(parsed.grace_minutes) };
            })();
      const result = receipt.receiptOnly
        ? await lookupProjectCuringReceipt(
            projectId,
            action,
            parsedInput,
            receipt.submissionId,
          )
        : operation === 'curing'
          ? await recordCuringRound(projectId, form, receipt.submissionId)
          : await createCuringPlan(projectId, form, receipt.submissionId);
      if (result.saved !== true) return { ok: false, message: result.message };
      const photoFailed =
        !receipt.receiptOnly &&
        operation === 'curing' &&
        Boolean(file) &&
        result.message !== 'Curing round recorded.';
      return {
        ok: !photoFailed,
        operation,
        projectId,
        submissionId: receipt.submissionId,
        ...(result.id ? { id: result.id } : {}),
        ...(typeof result.late === 'boolean' ? { late: result.late } : {}),
        message: result.message,
      };
    }
    if (receipt && operation === 'materials') {
      if (file) return invalid;
      const exactTarget = { ...item.parse(target), projectId };
      const result = receipt.receiptOnly
        ? await lookupProjectWorkItemMaterialReceipt(
            exactTarget,
            form,
            receipt.submissionId,
          )
        : await requestWorkItemMaterials(
            exactTarget,
            form,
            receipt.submissionId,
          );
      if (result.saved !== true) return { ok: false, message: result.message };
      return {
        ok: true,
        operation: 'materials',
        projectId,
        stageId: exactTarget.stageId,
        index: exactTarget.index,
        submissionId: receipt.submissionId,
        ...(result.materialIds ? { materialIds: result.materialIds } : {}),
        message: result.message,
      };
    }
    if (operation === 'schedule') {
      const item = schedule.parse(target);
      const exactTarget = { ...item, projectId };
      const result = receipt?.receiptOnly
        ? await lookupProjectItemScheduleReceipt(
            exactTarget,
            form,
            receipt.submissionId,
          )
        : receipt
          ? await saveProjectItemSchedule(
              exactTarget,
              form,
              receipt.submissionId,
            )
          : await saveProjectItemSchedule(exactTarget, form);
      if (result.saved !== true) return { ok: false, message: result.message };
      if (
        !Number.isInteger(result.version) ||
        result.version !== item.version + 1
      )
        return {
          ok: false,
          message:
            'The planned-date update could not be confirmed. Review the project before submitting again.',
        };
      return {
        ok: true,
        operation: 'schedule',
        projectId,
        stageId: item.stageId,
        kind: item.kind,
        index: item.index,
        version: result.version,
      };
    }
    const r = await run();
    // A curing round can be accepted before its evidence fails. Retain that
    // local photo for review without automatically replaying the recorded round.
    const ok = 'ok' in r ? r.ok : r.saved;
    return {
      ok:
        ok &&
        !(
          operation === 'curing' &&
          file &&
          r.message !== 'Curing round recorded.'
        ),
      message: r.message,
    };
  } catch (e) {
    if (e instanceof z.ZodError) return invalid;
    throw e;
  }
}
