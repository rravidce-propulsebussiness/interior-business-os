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
  quotations: ['quotation_number', 'quotationNumber', 'title'],
  invoices: ['invoice_number', 'document_number', 'number'],
  finance: ['invoice_number', 'document_number', 'number'],
  expenses: ['expense_number', 'bill_number', 'document_number', 'number'],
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
    case 'leads':
      subtitle = join([
        first(data, ['lead_number', 'number']),
        text(data.phone),
        text(data.location),
        text(data.stageName),
      ]);
      break;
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
