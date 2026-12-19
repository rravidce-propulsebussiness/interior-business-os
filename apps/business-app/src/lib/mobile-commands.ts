import { operationDefinitions } from '@business-os/core/operations-command';
import { offlineOperations } from './mobile-form';
import { canAccess } from '@business-os/auth';
import { canUseOperations } from '../app/dashboard/operations/access';

type Context = NonNullable<Parameters<typeof canAccess>[0]>;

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
    if (crm('lead.create')) allowed.cmd_create_lead = 'Leads';
    if (crm('crm.activity.create')) allowed.cmd_log_contact = 'Leads';
    if (crm('lead.manage')) allowed.cmd_priority = 'Leads';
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
  const site = ['Projects', 'Project Management', 'My Sites'].find((label) =>
    labels.has(label),
  );
  if (site) {
    for (const action of offlineOperations) {
      const definition = operationDefinitions[action];
      if (definition && canUseOperations(context, definition.permission))
        allowed['cmd_op_' + action] = site;
    }
    if (canUseOperations(context, 'task.manage')) allowed.cmd_task = site;
    if (canUseOperations(context, 'snag.create')) allowed.cmd_snag = site;
    if (canUseOperations(context, 'inventory.consume'))
      allowed.cmd_stock = site;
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
    if (!('input' in data) || !data.input || typeof data.input !== 'object')
      return false;
    if ('id' in data.input && !('version' in data.input)) return false;
    const { operationCommand } =
      await import('../app/dashboard/operations/actions');
    return !!(await operationCommand(data)).id;
  }
  switch (kind) {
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
    case 'cmd_appointment': {
      const { scheduleLeadActivity } =
        await import('../app/dashboard/crm/leads/lead-activity-actions');
      return (await scheduleLeadActivity(data)).ok;
    }
    case 'cmd_task':
    case 'cmd_snag':
    case 'cmd_stock': {
      if (!('kind' in data) || data.kind !== kind.slice(4)) return false;
      if (
        kind === 'cmd_stock' &&
        (!('idempotency_key' in data) || data.idempotency_key !== id)
      )
        return false;
      const { siteCommand } =
        await import('../app/dashboard/operations/actions');
      return (await siteCommand(data)).saved;
    }
    default:
      return false;
  }
}
