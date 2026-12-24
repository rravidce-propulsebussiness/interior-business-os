import { z } from 'zod';
import { operationDefinitions } from '@business-os/core/operations-command';
import { offlineOperations } from './mobile-form';
import { canAccess } from '@business-os/auth';
import { canUseOperations } from '../app/dashboard/operations/access';
import { leadCategoryCommand } from '../app/dashboard/crm/leads/lead-category-command';

type Context = NonNullable<Parameters<typeof canAccess>[0]>;
// Keep the historical form definitions readable while retiring generic delivery
// for commands that now have immutable retained originals and exact receipts.
const retainedOperations = new Set<string>([
  'save_project_execution_members',
  'save_inventory_locations',
  'save_vendor_execution_profiles',
  'save_inspection_templates',
  'save_handover_templates',
  'handover_save',
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
  'inspection_create',
  'inspection_save',
  'inspection_approve',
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
  'snag_create',
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
]);

// The phone uses this list to avoid offering writes to a read-only member.
// Recompute the list at delivery. Each existing action also checks the user's
// permissions, input and organization before calling its canonical RPC.
export function mobileCommands(context: Context, labels: Set<string>) {
  const allowed: Record<string, string> = {};
  const crm = (permission: string) =>
    canAccess(context, {
      organizationId: context.organizationId,
      permission,
      moduleKey: 'crm',
    });
  if (labels.has('Leads')) {
    if (crm('lead.view') && crm('crm.followup.manage'))
      allowed.cmd_followup_result = 'Leads';
    if (crm('lead.view') && crm('crm.site_visit.manage'))
      allowed.cmd_visit_result = 'Leads';
    if (crm('lead.create')) allowed.cmd_create_lead = 'Leads';
    if (crm('crm.activity.create')) allowed.cmd_log_contact = 'Leads';
    if (crm('lead.manage')) allowed.cmd_priority = 'Leads';
    if (crm('lead.view') && crm('lead.manage'))
      allowed.cmd_lead_category = 'Leads';
    if (crm('crm.followup.manage')) allowed.cmd_follow_up = 'Leads';
    if (crm('crm.followup.manage') || crm('crm.site_visit.manage'))
      allowed.cmd_appointment = 'Leads';
  }
  if (
    labels.has('Quotations') &&
    canAccess(context, {
      organizationId: context.organizationId,
      permission: 'quotation.edit',
      moduleKey: 'quotation',
    })
  )
    allowed.cmd_quote = 'Quotations';
  if (
    labels.has('Quotations') &&
    ['quotation.view', 'quotation.create'].every((permission) =>
      canAccess(context, {
        organizationId: context.organizationId,
        permission,
        moduleKey: 'quotation',
      }),
    )
  )
    allowed.cmd_clone_quote = 'Quotations';
  const site = ['Projects', 'Project Management', 'My Sites'].find((label) =>
    labels.has(label),
  );
  if (site) {
    // The Projects page checks per-site membership. Its existing RPCs
    // authorize the member's current role on this exact project at delivery.
    if (site === 'Projects' || site === 'My Sites') {
      allowed.cmd_report_add = site;
      allowed.cmd_check_add = site;
      allowed.cmd_request_materials = site;
    }
    for (const action of offlineOperations) {
      if (retainedOperations.has(action)) continue;
      const definition = operationDefinitions[action];
      if (definition && canUseOperations(context, definition.permission))
        allowed['cmd_op_' + action] = site;
    }
    if (canUseOperations(context, 'task.manage')) allowed.cmd_task = site;
  }
  return allowed;
}

export async function deliverMobileCommand(
  kind: string,
  id: string,
  fields: Record<string, string>,
) {
  if (Object.keys(fields).length !== 1 || !fields.payload) return false;
  const data: unknown = JSON.parse(fields.payload);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (kind.startsWith('cmd_op_')) {
    const action = offlineOperations.find((op) => 'cmd_op_' + op === kind);
    if (!action || !('action' in data) || data.action !== action) return false;
    if (retainedOperations.has(action)) return false;
    if (!('input' in data) || !data.input || typeof data.input !== 'object')
      return false;
    if ('id' in data.input && !('version' in data.input)) return false;
    const { operationCommand } =
      await import('../app/dashboard/operations/actions');
    return !!(await operationCommand(data)).id;
  }
  switch (kind) {
    case 'cmd_lead_category': {
      const result = leadCategoryCommand.safeParse(data);
      if (!result.success || result.data.leadId !== id) return false;
      const { classifyLead } =
        await import('../app/dashboard/crm/leads/[id]/lead-category-actions');
      return (await classifyLead(result.data)).ok === true;
    }
    case 'cmd_report_add':
    case 'cmd_check_add': {
      const result = z
        .object({
          projectId: z.uuid(),
          values: z.record(z.string(), z.string().max(6000)),
        })
        .strict()
        .safeParse(data);
      if (!result.success) return false;
      const keys =
        kind === 'cmd_check_add'
          ? ['title', 'due_date', 'notes']
          : [
              'report_date',
              'worker_count',
              'completed_work',
              'tomorrow_plan',
              'tomorrow_workers',
              'blockers',
              'checks_done',
              'checks_required',
            ];
      const form = new FormData();
      for (const [name, value] of Object.entries(result.data.values)) {
        if (!keys.includes(name)) return false;
        form.append(name, value);
      }
      const { saveProjectSite } =
        await import('../app/dashboard/projects/[id]/site/actions');
      return (await saveProjectSite(result.data.projectId, kind.slice(4), form))
        .saved;
    }
    case 'cmd_request_materials': {
      const result = z
        .object({
          projectId: z.uuid(),
          items: z.string(),
          stageId: z.uuid().optional(),
          activityIndex: z.number().int().min(0).max(300).optional(),
        })
        .strict()
        .safeParse(data);
      if (!result.success) return false;
      const { projectId, items, stageId, activityIndex } = result.data;
      const form = new FormData();
      form.set('items', items);
      const { saveProjectMaterials } =
        await import('../app/dashboard/projects/[id]/site/stage-checklist-actions');
      return (
        await saveProjectMaterials(projectId, form, stageId, activityIndex)
      ).saved;
    }
    case 'cmd_create_lead': {
      const { createQuickLead } =
        await import('../app/dashboard/crm/leads/quick-add-action');
      return (await createQuickLead(data)).ok;
    }
    case 'cmd_log_contact':
    case 'cmd_priority':
    case 'cmd_follow_up': {
      const actions =
        await import('../app/dashboard/crm/leads/lead-update-actions');
      const run =
        kind === 'cmd_log_contact'
          ? actions.logLeadUpdate
          : kind === 'cmd_priority'
            ? actions.changeLeadPriority
            : actions.scheduleLeadFollowUp;
      return (await run(data)).ok;
    }
    case 'cmd_followup_result':
    case 'cmd_visit_result': {
      if (
        !('kind' in data) ||
        data.kind !== (kind === 'cmd_visit_result' ? 'visit' : 'followup') ||
        !('id' in data) ||
        data.id !== id
      )
        return false;
      const { completeLeadActivity } =
        await import('../app/dashboard/crm/leads/lead-activity-actions');
      return (await completeLeadActivity(data)).ok;
    }
    case 'cmd_appointment': {
      const { scheduleLeadActivity } =
        await import('../app/dashboard/crm/leads/lead-activity-actions');
      return (await scheduleLeadActivity(data)).ok;
    }
    case 'cmd_stock':
    case 'cmd_snag':
      return false;
    case 'cmd_task': {
      if (!('kind' in data) || data.kind !== kind.slice(4)) return false;
      const { siteCommand } =
        await import('../app/dashboard/operations/actions');
      return (await siteCommand(data)).saved;
    }
    default:
      return false;
  }
}
