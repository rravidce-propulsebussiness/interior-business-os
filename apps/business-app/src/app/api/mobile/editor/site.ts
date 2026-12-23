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
} from '../../../dashboard/projects/[id]/site/curing-actions';
import {
  saveProjectStageItem,
  passProjectStageChecks,
  recordHomeownerDirectSupplierCashPayment,
} from '../../../dashboard/projects/[id]/site/stage-checklist-actions';
import {
  updateWorkItem,
  requestWorkItemMaterials,
} from '../../../dashboard/projects/[id]/site/work-item-actions';
import { submitProjectDrawing } from '../../../dashboard/projects/project-design-actions';
import {
  saveSignedAgreement,
  createAgreementException,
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
    if (receipt && operation !== 'schedule') return invalid;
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
