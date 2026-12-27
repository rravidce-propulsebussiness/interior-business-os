import { activeOrganization } from '@business-os/auth/server';
import { saveManualBoq } from '../../../dashboard/execution/boq-actions';
import { createStudioQuotation } from '../../../dashboard/quotations/studio-actions';
import { saveFloorwiseSftEstimate } from '../../../dashboard/quotations/construction-actions';
import { sftEstimateInputSchema } from '@business-os/core/sft-quotation';
import {
  saveInteriorProject,
  saveInteriorDefaults,
} from '../../../dashboard/execution/cutlist/actions';
import { financeCommand } from '../../../dashboard/finance/actions';
import { openOrCreateWonLeadProject } from '../../../dashboard/crm/leads/lead-project-actions';
import { runCrmCommand } from '../../../dashboard/crm/actions';
import { saveConstructionPaymentDefaults } from '../../../dashboard/settings/payment-default-actions';
import { deliverRecord } from './review';
import { deliverSite } from './site';
import { deliverQuotationConditions } from './conditions';
import { deliverQuotationAuthoring } from './quotation-authoring';
import { z } from 'zod';

const envelope = z.object({
  owner: z.string().length(73),
  kind: z.enum([
    'boq',
    'quote',
    'sft',
    'conditions',
    'custom-brand',
    'interior-line',
    'interior-package',
    'cutlist',
    'defaults',
    'finance',
    'site',
    'workflow',
    'record',
    'crm',
    'project',
    'operation',
    'operation-work-order',
    'operation-work-order-receipt',
    'operation-request',
    'operation-request-receipt',
    'operation-handover',
    'operation-handover-receipt',
    'operation-plan',
    'operation-plan-receipt',
    'operation-structure',
    'operation-structure-receipt',
    'operation-inspection',
    'operation-inspection-receipt',
    'operation-stock',
    'operation-stock-receipt',
    'operation-admin',
    'operation-admin-receipt',
    'operation-snag',
    'operation-snag-receipt',
    'project-schedule',
    'project-schedule-receipt',
    'project-curing',
    'project-curing-receipt',
    'project-material-request',
    'project-material-request-receipt',
    'project-agreement',
    'project-agreement-receipt',
    'project-role',
    'project-role-receipt',
    'project-commercial',
    'project-commercial-receipt',
    'notification-preferences',
    'team-admin',
    'team-admin-receipt',
    'project-gate',
    'project-gate-receipt',
    'project-stage-lifecycle',
    'project-stage-lifecycle-receipt',
    'project-marketplace-request',
    'project-marketplace-request-receipt',
    'project-stage-qc',
    'project-stage-qc-receipt',
    'project-material-transition',
    'project-material-transition-receipt',
    'project-procurement',
    'project-procurement-receipt',
    'company-settings',
    'company-settings-receipt',
    'project-stage-field',
    'project-stage-field-receipt',
    'project-site-report',
    'project-site-report-receipt',
  ]),
  input: z.record(z.string(), z.unknown()),
  submissionId: z.uuid().optional(),
  photoSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  // Receipt lookup is a distinct kind, never an ignorable wire flag.
  receiptOnly: z.never().optional(),
});
function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
// A stable endpoint survives website deployments between capture and sync.
// Each command still runs the normal permission, ownership and version checks.
export async function POST(request: Request) {
  const multipart =
    request.headers.get('content-type')?.startsWith('multipart/form-data;') ===
    true;
  const origin = request.headers.get('origin');
  if (
    !origin ||
    !URL.canParse(origin) ||
    !/^https?:/.test(origin) ||
    request.headers.get('x-business-editor') !== '1' ||
    (!multipart &&
      !request.headers.get('content-type')?.startsWith('application/json')) ||
    ![
      request.headers.get('host'),
      new URL(request.url).host,
      request.headers.get('sec-fetch-site') === 'same-origin'
        ? request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
        : null,
    ].includes(new URL(origin).host)
  )
    return reply({ ok: false }, 403);
  if (
    Number(request.headers.get('content-length')) >
    (multipart ? 9 * 1024 * 1024 : 6000000)
  )
    return reply({ ok: false }, 413);
  const context = await activeOrganization();
  if (!context) return reply({ ok: false }, 401);
  let file: File | null = null;
  let raw: string;
  if (multipart) {
    const body = await request.formData().catch(() => null);
    const part = body?.get('file');
    const data = body?.get('envelope');
    if (
      !(part instanceof File) ||
      part.size <= 0 ||
      part.size > 8 * 1024 * 1024 ||
      typeof data !== 'string' ||
      data.length > 256000
    )
      return reply({ ok: false }, 400);
    file = part;
    raw = data;
  } else raw = await request.text();
  if (raw.length > 6000000) return reply({ ok: false }, 413);
  const parsed = envelope.safeParse(
    await Promise.resolve()
      .then(() => JSON.parse(raw))
      .catch(() => null),
  );
  if (!parsed.success) return reply({ ok: false }, 400);
  const { owner, kind, input, submissionId } = parsed.data;
  if (owner !== context.userId + ':' + context.organizationId)
    return reply({ ok: false }, 403);
  const { photoSha256 } = parsed.data;
  if (
    photoSha256 &&
    (kind !== 'project-curing-receipt' || input.operation !== 'curing')
  )
    return reply({ ok: false }, 400);
  // Distinct kinds are essential: older endpoints reject their enum values.
  // An unknown flag on legacy kind:'site' could otherwise be stripped and a
  // read-only receipt lookup accidentally dispatched as another mutation.
  if (kind === 'project-schedule' || kind === 'project-schedule-receipt') {
    if (!submissionId || file || input.operation !== 'schedule')
      return reply({ ok: false }, 400);
    return reply(
      await deliverSite(input, null, {
        submissionId,
        ...(kind === 'project-schedule-receipt'
          ? { receiptOnly: true as const }
          : {}),
      }),
    );
  }
  if (kind === 'project-curing' || kind === 'project-curing-receipt') {
    const receiptOnly = kind === 'project-curing-receipt';
    if (
      !submissionId ||
      (input.operation !== 'curing' && input.operation !== 'plan') ||
      (file && (receiptOnly || input.operation === 'plan'))
    )
      return reply({ ok: false }, 400);
    const result = await deliverSite(input, receiptOnly ? null : file, {
      submissionId,
      ...(receiptOnly ? { receiptOnly: true as const } : {}),
    });
    if (!photoSha256 || !result.ok) return reply(result);
    const { confirmCuringPhoto } = await import('./curing-photo');
    const confirmed = await confirmCuringPhoto(
      request,
      context.organizationId,
      input,
      result,
      photoSha256,
    );
    return reply(confirmed ? { ...result, photoSha256 } : { ok: false });
  }
  if (
    kind === 'project-material-request' ||
    kind === 'project-material-request-receipt'
  ) {
    if (!submissionId || file || input.operation !== 'materials')
      return reply({ ok: false }, 400);
    return reply(
      await deliverSite(input, null, {
        submissionId,
        ...(kind === 'project-material-request-receipt'
          ? { receiptOnly: true as const }
          : {}),
      }),
    );
  }
  if (kind === 'project-agreement' || kind === 'project-agreement-receipt') {
    const receiptOnly = kind === 'project-agreement-receipt';
    if (
      !submissionId ||
      (input.operation !== 'agreement' && input.operation !== 'exception') ||
      (file && receiptOnly)
    )
      return reply({ ok: false }, 400);
    return reply(
      await deliverSite(input, receiptOnly ? null : file, {
        submissionId,
        ...(receiptOnly ? { receiptOnly: true as const } : {}),
      }),
    );
  }
  if (kind === 'project-role' || kind === 'project-role-receipt') {
    const receiptOnly = kind === 'project-role-receipt';
    if (
      !submissionId ||
      file ||
      (input.operation !== 'role' && input.operation !== 'remove_role')
    )
      return reply({ ok: false }, 400);
    return reply(
      await deliverSite(input, null, {
        submissionId,
        ...(receiptOnly ? { receiptOnly: true as const } : {}),
      }),
    );
  }
  if (kind === 'project-commercial' || kind === 'project-commercial-receipt') {
    if (!submissionId || file) return reply({ ok: false }, 400);
    const { commitProjectCommercial, lookupProjectCommercialReceipt } =
      await import('../../../dashboard/projects/project-commercial-receipt-actions');
    const result =
      kind === 'project-commercial-receipt'
        ? await lookupProjectCommercialReceipt(input, submissionId)
        : await commitProjectCommercial(input, submissionId);
    return reply(result);
  }
  if (kind === 'notification-preferences') {
    if (!submissionId || file) return reply({ ok: false }, 400);
    const { applyPreferences } = await import('./notification-preferences');
    return reply(await applyPreferences(owner, submissionId, input));
  }
  if (kind === 'team-admin' || kind === 'team-admin-receipt') {
    if (!submissionId || file) return reply({ ok: false }, 400);
    const { commitTeamAdmin, lookupTeamAdminReceipt } =
      await import('../../../dashboard/company/team/receipt-actions');
    const result =
      kind === 'team-admin-receipt'
        ? await lookupTeamAdminReceipt(input, submissionId)
        : await commitTeamAdmin(input, submissionId);
    return reply(result);
  }
  if (kind === 'project-gate' || kind === 'project-gate-receipt') {
    if (!submissionId || file || input.operation !== 'gate_add')
      return reply({ ok: false }, 400);
    const { deliverProjectGate } = await import('./project-gate');
    return reply(
      await deliverProjectGate(
        input,
        submissionId,
        kind === 'project-gate-receipt',
      ),
    );
  }
  if (
    kind === 'project-marketplace-request' ||
    kind === 'project-marketplace-request-receipt'
  ) {
    if (!submissionId || file || input.operation !== 'marketplace_request')
      return reply({ ok: false }, 400);
    const { deliverProjectMarketplace } = await import('./project-marketplace');
    return reply(
      await deliverProjectMarketplace(
        input,
        submissionId,
        kind === 'project-marketplace-request-receipt',
      ),
    );
  }
  if (
    kind === 'project-site-report' ||
    kind === 'project-site-report-receipt'
  ) {
    if (!submissionId || file || input.operation !== 'site_report')
      return reply({ ok: false }, 400);
    const { deliverProjectDailyReport } =
      await import('./project-daily-report');
    return reply(
      await deliverProjectDailyReport(
        input,
        submissionId,
        kind === 'project-site-report-receipt',
      ),
    );
  }
  if (kind === 'company-settings' || kind === 'company-settings-receipt') {
    if (!submissionId || file || input.operation !== 'settings_save')
      return reply({ ok: false }, 400);
    if (input.organizationId !== context.organizationId)
      return reply({ ok: false }, 403);
    const { deliverCompanySettings } = await import('./company-settings');
    return reply(
      await deliverCompanySettings(
        input,
        submissionId,
        kind === 'company-settings-receipt',
      ),
    );
  }
  if (
    kind === 'project-material-transition' ||
    kind === 'project-material-transition-receipt'
  ) {
    if (!submissionId || file || input.operation !== 'material_transition')
      return reply({ ok: false }, 400);
    const { deliverProjectMaterial } = await import('./project-material');
    return reply(
      await deliverProjectMaterial(
        input,
        submissionId,
        kind === 'project-material-transition-receipt',
      ),
    );
  }
  if (
    kind === 'project-procurement' ||
    kind === 'project-procurement-receipt'
  ) {
    if (
      !submissionId ||
      file ||
      !['material_order_permission', 'material_homeowner_cash'].includes(
        String(input.operation),
      )
    )
      return reply({ ok: false }, 400);
    const { deliverProjectProcurement } = await import('./project-procurement');
    return reply(
      await deliverProjectProcurement(
        input,
        submissionId,
        kind === 'project-procurement-receipt',
      ),
    );
  }
  if (
    kind === 'project-stage-field' ||
    kind === 'project-stage-field-receipt'
  ) {
    if (
      !submissionId ||
      input.operation !== 'stage_field' ||
      (file && kind === 'project-stage-field-receipt')
    )
      return reply({ ok: false }, 400);
    const { deliverProjectField } = await import('./project-field');
    return reply(
      await deliverProjectField(
        input,
        submissionId,
        file,
        kind === 'project-stage-field-receipt',
      ),
    );
  }
  if (kind === 'project-stage-qc' || kind === 'project-stage-qc-receipt') {
    if (
      !submissionId ||
      input.operation !== 'stage_qc' ||
      (file && kind === 'project-stage-qc-receipt')
    )
      return reply({ ok: false }, 400);
    const { deliverProjectQc } = await import('./project-qc');
    return reply(
      await deliverProjectQc(
        input,
        submissionId,
        file,
        kind === 'project-stage-qc-receipt',
      ),
    );
  }
  if (
    kind === 'project-stage-lifecycle' ||
    kind === 'project-stage-lifecycle-receipt'
  ) {
    if (!submissionId || file || input.operation !== 'stage_execution')
      return reply({ ok: false }, 400);
    const { deliverProjectStage } = await import('./project-stage');
    return reply(
      await deliverProjectStage(
        input,
        submissionId,
        kind === 'project-stage-lifecycle-receipt',
      ),
    );
  }
  if (kind === 'operation-request' || kind === 'operation-request-receipt') {
    if (
      !submissionId ||
      file ||
      ![
        'request_create',
        'request_submit',
        'request_approve',
        'request_reject',
        'request_cancel',
      ].includes(String(input.operation))
    )
      return reply({ ok: false }, 400);
    const { deliverOperationRequest } = await import('./operation-request');
    return reply(
      await deliverOperationRequest(
        input,
        submissionId,
        kind === 'operation-request-receipt',
      ),
    );
  }
  if (kind === 'operation-handover' || kind === 'operation-handover-receipt') {
    if (
      !submissionId ||
      file ||
      !['handover_create', 'handover_save', 'handover_approve'].includes(
        String(input.operation),
      )
    )
      return reply({ ok: false }, 400);
    const { deliverOperationHandover } = await import('./operation-handover');
    return reply(
      await deliverOperationHandover(
        input,
        submissionId,
        kind === 'operation-handover-receipt',
      ),
    );
  }
  if (kind === 'operation-plan' || kind === 'operation-plan-receipt') {
    if (
      !submissionId ||
      file ||
      ![
        'plan_create',
        'plan_revise',
        'plan_refresh',
        'plan_approve',
        'plan_status',
      ].includes(String(input.operation))
    )
      return reply({ ok: false }, 400);
    const { deliverOperationPlan } = await import('./operation-plan');
    return reply(
      await deliverOperationPlan(
        input,
        submissionId,
        kind === 'operation-plan-receipt',
      ),
    );
  }
  if (
    kind === 'operation-structure' ||
    kind === 'operation-structure-receipt'
  ) {
    if (
      !submissionId ||
      file ||
      ![
        'save_work_packages',
        'save_project_milestones',
        'save_project_tasks',
        'dependency_add',
        'dependency_remove',
      ].includes(String(input.operation))
    )
      return reply({ ok: false }, 400);
    const { deliverOperationStructure } = await import('./operation-structure');
    return reply(
      await deliverOperationStructure(
        input,
        submissionId,
        kind === 'operation-structure-receipt',
      ),
    );
  }
  if (
    kind === 'operation-inspection' ||
    kind === 'operation-inspection-receipt'
  ) {
    if (
      !submissionId ||
      file ||
      !['inspection_create', 'inspection_save', 'inspection_approve'].includes(
        String(input.operation),
      )
    )
      return reply({ ok: false }, 400);
    const { deliverOperationInspection } =
      await import('./operation-inspection');
    return reply(
      await deliverOperationInspection(
        input,
        submissionId,
        kind === 'operation-inspection-receipt',
      ),
    );
  }
  if (kind === 'operation-stock' || kind === 'operation-stock-receipt') {
    if (
      !submissionId ||
      file ||
      ![
        'stock_purchase_receipt',
        'stock_transfer',
        'stock_issue_to_site',
        'stock_return_from_site',
        'stock_consumption',
        'stock_scrap',
        'stock_damage',
        'stock_adjustment',
        'stock_count',
        'stock_reversal',
      ].includes(String(input.operation))
    )
      return reply({ ok: false }, 400);
    const { deliverOperationStock } = await import('./operation-stock');
    return reply(
      await deliverOperationStock(
        input,
        submissionId,
        kind === 'operation-stock-receipt',
      ),
    );
  }
  if (kind === 'operation-admin' || kind === 'operation-admin-receipt') {
    if (!submissionId || file) return reply({ ok: false }, 400);
    const { deliverOperationAdmin } = await import('./operation-admin');
    return reply(
      await deliverOperationAdmin(
        input,
        submissionId,
        kind === 'operation-admin-receipt',
      ),
    );
  }
  if (kind === 'operation-snag' || kind === 'operation-snag-receipt') {
    if (
      !submissionId ||
      file ||
      ![
        'snag_create',
        'snag_assign',
        'snag_in_progress',
        'snag_ready_for_review',
        'snag_verified',
        'snag_closed',
        'snag_reopened',
      ].includes(String(input.operation))
    )
      return reply({ ok: false }, 400);
    const { deliverOperationSnag } = await import('./operation-snag');
    return reply(
      await deliverOperationSnag(
        input,
        submissionId,
        kind === 'operation-snag-receipt',
      ),
    );
  }
  if (
    kind === 'operation-work-order' ||
    kind === 'operation-work-order-receipt'
  ) {
    if (
      !submissionId ||
      file ||
      ![
        'work_order_create',
        'work_order_issue',
        'work_order_cancel',
        'work_order_progress',
        'work_order_measure',
        'measurement_verify',
        'measurement_reject',
        'measurement_certify',
      ].includes(String(input.operation))
    )
      return reply({ ok: false }, 400);
    const { deliverOperationWorkOrder } =
      await import('./operation-work-order');
    return reply(
      await deliverOperationWorkOrder(
        input,
        submissionId,
        kind === 'operation-work-order-receipt',
      ),
    );
  }
  if (submissionId !== undefined) return reply({ ok: false }, 400);
  if (kind === 'site') return reply(await deliverSite(input, file));
  if (file) return reply({ ok: false }, 400);
  if (kind === 'operation') {
    const { deliverOperation } = await import('./operation');
    return deliverOperation(input);
  }
  if (kind === 'conditions') return deliverQuotationConditions(request, input);
  if (
    kind === 'custom-brand' ||
    kind === 'interior-line' ||
    kind === 'interior-package'
  )
    return deliverQuotationAuthoring(kind, input);
  if (kind === 'record' && input.section === 'attendance') {
    const { deliverAttendance } = await import('./attendance');
    return reply(await deliverAttendance(input, owner));
  }
  if (kind === 'record')
    return reply(await deliverRecord(input, context.organizationId));
  if (kind === 'crm') {
    if (!['assign', 'stage'].includes(String(input.action)))
      return reply({ ok: false }, 422);
    const result = await runCrmCommand(input);
    return reply({ ...result, ok: Boolean(result.id) });
  }
  if (kind === 'project') return reply(await openOrCreateWonLeadProject(input));
  if (kind === 'workflow') {
    if (
      input.localPreparation === true ||
      typeof input.industry !== 'string' ||
      !Array.isArray(input.rows)
    )
      return reply({ ok: false }, 422);
    const data = new FormData();
    data.set('industryKey', input.industry);
    data.set('rows', JSON.stringify(input.rows));
    const result = await saveConstructionPaymentDefaults(
      { saved: false, message: '' },
      data,
    );
    return reply({ ok: result.saved, message: result.message });
  }
  if (kind === 'cutlist') {
    if (input.id && !input.version) return reply({ ok: false }, 422);
    return reply(await saveInteriorProject(input));
  }
  if (kind === 'defaults') return reply(await saveInteriorDefaults(input));
  if (kind === 'finance') {
    const result = await financeCommand(input);
    return reply({
      ok: Boolean(result.id),
      message: result.message,
      id: result.id,
    });
  }
  if (kind === 'boq') return reply(await saveManualBoq(input));
  if (kind === 'quote') return reply(await createStudioQuotation(input));
  const estimate = z
    .object({
      id: z.uuid(),
      version: z.number().int().positive(),
      input: sftEstimateInputSchema,
    })
    .safeParse(input);
  if (!estimate.success)
    return reply(
      { ok: false, message: 'Check the quotation measurements.' },
      422,
    );
  const result = await saveFloorwiseSftEstimate(
    estimate.data.id,
    estimate.data.version,
    estimate.data.input,
  );
  return reply({
    ok: Boolean(result.id),
    message: result.message,
    version: result.version,
  });
}
