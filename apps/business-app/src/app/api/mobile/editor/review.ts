import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { saveCrm } from '../../../dashboard/crm/actions';
import { saveCommercial } from '../../../dashboard/commercial/actions';
import { saveCatalog } from '../../../dashboard/catalog/actions';
import { operationCommand } from '../../../dashboard/operations/actions';
import { parseOperationCreation } from '../../../dashboard/operations/operation-create';
import { operationDefinitions } from '@business-os/core/operations-command';
import { operationsServices } from '../../../dashboard/operations/service';
import { reviewClientPaymentProof } from '../../../dashboard/finance/payment-proof-actions';

const values = z.record(z.string(), z.unknown());
const catalog = z.object({
  entity: z.enum([
    'catalog_categories',
    'catalog_items',
    'catalog_item_attributes',
    'catalog_attribute_options',
    'price_books',
    'price_book_items',
    'pricing_modifiers',
    'pricing_costs',
  ]),
  data: values,
  replace: z
    .object({ id: z.uuid(), version: z.number().int().positive() })
    .optional(),
});
const proof = z.object({
  proof: z.uuid(),
  action: z.enum(['approve', 'reject']),
  confirm: z.boolean(),
  allowPartial: z.boolean(),
  method: z.string(),
  note: z.string().max(1000),
});
const invalid = {
  ok: false,
  message: 'Check the original entry and your current permissions.',
};
const retainedOperations = new Set([
  'save_project_execution_members',
  'save_inventory_locations',
  'save_vendor_execution_profiles',
  'save_inspection_templates',
  'save_handover_templates',
  'request_create',
  'request_submit',
  'request_approve',
  'request_reject',
  'request_cancel',
  'handover_create',
  'handover_save',
  'handover_approve',
  'plan_create',
  'plan_revise',
  'plan_refresh',
  'plan_approve',
  'plan_status',
  'save_work_packages',
  'save_project_milestones',
  'save_project_tasks',
  'dependency_add',
  'dependency_remove',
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
function hasRetainedOperation(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const command = value as Record<string, unknown>;
  return [command.action, command.operation].some(
    (action) => typeof action === 'string' && retainedOperations.has(action),
  );
}
export async function deliverRecord(
  input: Record<string, unknown>,
  org: string,
) {
  // Generic originals carry no replacement typed receipt identity. Recognize
  // either action alias so a conflicting alias cannot release retained work.
  if (
    [
      'operation_handover',
      'operation_plan',
      'operation_structure',
      'operation_inspection',
      'operation_stock',
      'operation_snag',
      'operation_admin',
    ].includes(String(input.section)) ||
    (['operation_create', 'operations'].includes(String(input.section)) &&
      hasRetainedOperation(input.values))
  )
    return invalid;
  if (input.section === 'operation_create') {
    try {
      const command = parseOperationCreation(input);
      const { action } = command.values;
      const definition = operationDefinitions[action]!;
      const s = await operationsServices(definition.permission);
      if (s.context.organizationId !== org) return invalid;
      const project = await s.client
        .from('projects')
        .select('id')
        .eq('organization_id', org)
        .eq('id', command.projectId)
        .maybeSingle();
      if (project.error || project.data?.id !== command.projectId)
        return invalid;
      // Use the same authenticated company service as the project check.
      // A second active-organization lookup could target a switched company.
      const result = await s.operations.command(command.values);
      const id = z.uuid().safeParse(result.id);
      if (!id.success || result.entity !== definition.entity) return invalid;
      try {
        revalidatePath('/dashboard', 'layout');
      } catch {
        // The exact committed record remains acknowledged.
      }
      return {
        ok: true,
        id: id.data,
        entity: definition.entity,
        projectId: command.projectId,
        action,
        message: 'Saved.',
      };
    } catch {
      return invalid;
    }
  }
  const parsed = values.safeParse(input.values);
  if (!parsed.success) return invalid;
  const data = parsed.data;
  let result: { message: string; id?: string };
  switch (input.section) {
    case 'operations':
      result = await operationCommand(data);
      break;
    case 'branding':
      if (data.organization_id !== org) return invalid;
      result = await saveCommercial('organization_quotation_settings', data);
      break;
    case 'lead':
      if (
        !z.uuid().safeParse(data.id).success ||
        !z.number().int().positive().safeParse(data.version).success
      )
        return invalid;
      result = await saveCrm('leads', data);
      break;
    case 'catalog': {
      const record = catalog.safeParse(data);
      if (!record.success || record.data.data.organization_id !== org)
        return invalid;
      result = await saveCatalog(
        org,
        record.data.entity,
        record.data.data,
        record.data.replace,
      );
      break;
    }
    case 'proof': {
      const review = proof.safeParse(data);
      if (!review.success) return invalid;
      const form = new FormData();
      for (const [name, value] of Object.entries(review.data)) {
        if (typeof value === 'string') form.set(name, value);
        else if (value) form.set(name, 'on');
      }
      const outcome = await reviewClientPaymentProof(
        { success: false, message: '' },
        form,
      );
      return { ok: outcome.success, message: outcome.message };
    }
    default:
      return invalid;
  }
  return { ok: Boolean(result.id), message: result.message };
}
