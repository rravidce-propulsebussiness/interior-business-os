import { leadFollowUpDate } from './lead-follow-up.ts';

type RecordData = Readonly<Record<string, unknown>>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
function first(data: RecordData, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(data[key]);
    if (value) return value;
  }
  return '';
}
function join(values: readonly string[]): string {
  return [...new Set(values.filter(Boolean))].join(' · ');
}
function address(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return text(value);
  const row = value as RecordData;
  return join([
    first(row, ['line1', 'address_line_1']),
    text(row.city),
    first(row, ['region', 'state']),
    first(row, ['postal_code', 'pincode']),
  ]);
}
const identifiers: Readonly<Record<string, readonly string[]>> = {
  salaries: ['employeeName', 'employee_name'],
  quotations: ['quotation_number', 'quotationNumber', 'title'],
  invoices: ['invoice_number', 'document_number', 'number'],
  finance: ['invoice_number', 'document_number', 'number'],
  expenses: ['expense_number', 'bill_number', 'document_number', 'number'],
  payments: ['payment_number', 'receipt_number', 'document_number', 'number'],
  subcontractor_work_orders: ['work_order_number', 'document_number', 'number'],
  project_inspections: ['inspection_number', 'title', 'code'],
  project_snags: ['snag_number', 'title', 'code'],
  handover_records: ['handover_number', 'title', 'code'],
  material_issue_requests: ['request_number', 'title', 'code'],
  inventory_lots: ['lot_number', 'batch_number', 'code'],
  orders: ['order_number', 'document_number', 'number'],
};

export function recordTitle(
  data: RecordData,
  fallback = 'Untitled draft',
  module = '',
): string {
  return (
    first(data, [
      ...(identifiers[module] ?? []),
      'display_name',
      'name',
      'title',
      'quotation_number',
      'quotationNumber',
      'invoice_number',
      'document_number',
      'lead_number',
      'employee_code',
      'code',
      'description',
    ]) || fallback
  );
}

export function registerPresentation(
  module: string,
  data: RecordData,
  state?: string,
) {
  const title = recordTitle(data, 'Untitled record', module);
  const status = text(state) || first(data, ['status', 'lifecycle']);
  let subtitle: string;
  switch (module) {
    case 'leads': {
      const followUp = leadFollowUpDate(data.local_follow_up_date);
      const followUpLabel =
        followUp === data.local_follow_up_completed_for
          ? 'Completed follow-up '
          : 'Follow-up ';
      subtitle = join([
        first(data, ['lead_number', 'number']),
        text(data.phone),
        text(data.location),
        text(data.stageName),
        followUp ? followUpLabel + followUp : '',
      ]);
      break;
    }
    case 'projects': {
      const progress = data.progress;
      subtitle = join([
        text(data.code),
        first(data, ['project_type', 'projectType']),
        address(data.site_address) ||
          address(data.address) ||
          join([text(data.city), text(data.region)]),
        typeof progress === 'number' &&
        Number.isFinite(progress) &&
        progress >= 0 &&
        progress <= 100
          ? `${progress}% complete`
          : '',
      ]);
      break;
    }
    case 'quotations':
      subtitle = join([
        first(data, ['customer_name', 'customerName', 'customer']),
        first(data, ['project_name', 'projectName']),
        text(data.industry),
      ]);
      break;
    case 'invoices':
    case 'finance':
    case 'expenses':
      subtitle = join([
        first(data, ['partyName', 'customer_name', 'vendor_name']),
        first(data, ['document_date', 'invoice_date', 'date']),
      ]);
      break;
    case 'employees':
      subtitle = join([
        first(data, ['employee_code', 'code']),
        first(data, ['role', 'designation']),
        text(data.department),
      ]);
      break;
    case 'salaries':
      subtitle = join([
        first(data, ['employee_code', 'code']),
        first(data, ['salaryMonth', 'period', 'month', 'pay_period']),
        text(data.department),
      ]);
      break;
    case 'customers':
      subtitle = join([
        text(data.phone),
        text(data.email),
        first(data, ['customer_type', 'customerType']),
      ]);
      break;
    case 'payments':
      subtitle = join([
        first(data, ['partyName', 'customer_name', 'vendor_name']),
        first(data, ['payment_method', 'mode', 'method']),
        first(data, ['payment_date', 'document_date', 'date']),
      ]);
      break;
    case 'boq':
      subtitle = join([
        first(data, ['code', 'document_number']),
        first(data, ['project_name', 'projectName']),
        text(data.currency),
      ]);
      break;
    case 'cutlist':
      subtitle = join([
        first(data, ['code', 'project_name', 'projectName']),
        text(data.material),
        text(data.board_thickness),
      ]);
      break;
    case 'subcontractor_work_orders':
    case 'work_measurements':
      subtitle = join([
        first(data, ['vendor_name', 'contractor_name', 'partyName']),
        first(data, ['trade', 'scope', 'work_type']),
        first(data, ['measurement_date', 'order_date', 'date']),
      ]);
      break;
    case 'project_inspections':
    case 'handover_records':
      subtitle = join([
        first(data, ['project_name', 'projectName']),
        first(data, ['location', 'area', 'zone']),
        first(data, ['inspection_date', 'handover_date', 'scheduled_date']),
      ]);
      break;
    case 'project_snags':
      subtitle = join([
        first(data, ['location', 'area', 'zone']),
        first(data, ['severity', 'priority']),
        first(data, ['due_date', 'target_date']),
      ]);
      break;
    case 'material_issue_requests':
      subtitle = join([
        first(data, ['project_name', 'projectName']),
        first(data, ['location', 'area', 'site_name']),
        first(data, ['required_date', 'request_date', 'date']),
      ]);
      break;
    case 'inventory_transactions':
    case 'inventory_movements':
    case 'inventory_counts':
      subtitle = join([
        first(data, ['transaction_type', 'movement_type', 'count_type']),
        first(data, ['sku', 'item_code', 'material_code']),
        first(data, [
          'transaction_date',
          'movement_date',
          'count_date',
          'date',
        ]),
      ]);
      break;
    case 'inventory_lots':
      subtitle = join([
        first(data, ['sku', 'item_code', 'material_code']),
        first(data, ['location_name', 'warehouse']),
      ]);
      break;
    case 'execution_plans':
    case 'work_packages':
    case 'project_milestones':
    case 'project_tasks':
      subtitle = join([
        first(data, ['code', 'package_code']),
        first(data, ['phase', 'stage', 'stageName']),
        first(data, ['due_date', 'target_date']),
      ]);
      break;
    case 'marketplace':
    case 'orders':
      subtitle = join([
        first(data, ['vendor_name', 'supplier_name', 'partyName']),
        text(data.category),
        first(data, ['order_date', 'date']),
      ]);
      break;
    case 'packages':
    case 'rates':
    case 'ratecard':
      subtitle = join([
        text(data.code),
        text(data.category),
        first(data, ['unit', 'uom']),
      ]);
      break;
    case 'whatsapp':
      subtitle = join([
        text(data.phone),
        text(data.channel),
        first(data, ['stageName', 'assignedName']),
      ]);
      break;
    default:
      subtitle = join([
        text(data.phone),
        text(data.location),
        address(data.site_address),
        text(data.description),
      ]);
  }
  return { title, subtitle, status: status.replace(/[_-]+/g, ' ') };
}
