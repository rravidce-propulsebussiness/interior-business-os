import { invoiceInputSchema } from '@business-os/core/finance';
import { z } from 'zod';

type InvoiceItem = {
  description: string;
  source_type: string;
  quantity: string;
  unit: string;
  unit_rate: string;
  discount: string;
};
type DraftInvoice = {
  issue_date: string;
  due_date: string | null;
  notes: string;
  terms: string;
  place_of_supply: string;
  billing_state: string;
};
export const invoiceLineColumns =
  'description,quantity,unit,unit_rate,discount,tax_code_id,hsn_sac,source_type,source_id';
export function invoiceFields(invoice: DraftInvoice, items: InvoiceItem[]) {
  const values: Record<string, string> = {
    issue_date: invoice.issue_date,
    due_date: invoice.due_date ?? '',
    place_of_supply: invoice.place_of_supply,
    billing_state: invoice.billing_state,
    notes: invoice.notes,
    terms: invoice.terms,
  };
  items.forEach((item, i) => {
    const prefix = 'line_' + (i + 1) + '_';
    values[prefix + 'description'] = item.description;
    if (item.source_type === 'manual') {
      values[prefix + 'quantity'] = item.quantity;
      values[prefix + 'unit'] = item.unit;
      values[prefix + 'unit_rate'] = item.unit_rate;
      values[prefix + 'discount'] = item.discount;
    }
  });
  return values;
}
export function invoiceUpdate(
  invoice: DraftInvoice & {
    id: string;
    version: number;
    invoice_type: string;
    tax_mode: string;
    tax_application: string;
    tax_code_id: string | null;
  },
  items: InvoiceItem[],
  fields: Record<string, string>,
) {
  const allowed = invoiceFields(invoice, items);
  if (
    Object.keys(fields).length !== Object.keys(allowed).length ||
    Object.keys(fields).some((k) => !Object.hasOwn(allowed, k))
  )
    return null;
  if (
    fields.due_date &&
    fields.issue_date &&
    fields.due_date < fields.issue_date
  )
    return null;
  const lines = items.map((item, i) => {
    const prefix = 'line_' + (i + 1) + '_';
    if (item.source_type !== 'manual')
      return { ...item, description: fields[prefix + 'description'] };
    return {
      ...item,
      description: fields[prefix + 'description'],
      quantity: fields[prefix + 'quantity'],
      unit: fields[prefix + 'unit'],
      unit_rate: fields[prefix + 'unit_rate'],
      discount: fields[prefix + 'discount'],
    };
  });
  const { id, version, invoice_type, tax_mode, tax_application, tax_code_id } =
    invoice;
  const parsed = invoiceInputSchema.safeParse({
    id,
    version,
    invoice_type,
    tax_mode,
    tax_application,
    tax_code_id,
    issue_date: fields.issue_date,
    due_date: fields.due_date || null,
    place_of_supply: fields.place_of_supply,
    billing_state: fields.billing_state,
    notes: fields.notes,
    terms: fields.terms,
    items: lines,
  });
  return parsed.success ? parsed.data : null;
}

const panel = z.object({
  quantity: z.number().int().positive(),
  item: z.string(),
  panel: z.string(),
  material: z.string(),
  innerLaminate: z.string(),
  outerLaminate: z.string(),
  matchLaminateSides: z.boolean(),
});
const cutlist = z.object({
  customerName: z.string(),
  projectCode: z.string(),
  siteAddress: z.string(),
  contactPhone: z.string(),
  panels: z.array(panel),
});
export function cutlistFields(title: string, document: unknown) {
  const result = cutlist.safeParse(document);
  const fields: Record<string, string> = { title };
  if (!result.success) return fields;
  const { customerName, projectCode, siteAddress, contactPhone, panels } =
    result.data;
  Object.assign(fields, {
    customer_name: customerName,
    project_code: projectCode,
    site_address: siteAddress,
    contact_phone: contactPhone,
  });
  panels.slice(0, 30).forEach((p, i) => {
    const k = 'panel_' + (i + 1) + '_';
    fields[k + 'item'] = p.item;
    fields[k + 'panel'] = p.panel;
    fields[k + 'quantity'] = String(p.quantity);
    fields[k + 'inner_laminate'] = p.innerLaminate;
    if (!p.matchLaminateSides) fields[k + 'outer_laminate'] = p.outerLaminate;
  });
  return fields;
}
export function updateCutlist(
  document: unknown,
  fields: Record<string, string>,
) {
  if (
    !document ||
    typeof document !== 'object' ||
    Array.isArray(document) ||
    !fields.title?.trim() ||
    fields.title.length > 200
  )
    return null;
  // Earlier APKs only send title.
  if (Object.keys(fields).length === 1)
    return { ...document, projectName: fields.title };
  const allowed = cutlistFields(fields.title, document);
  if (
    Object.keys(fields).length !== Object.keys(allowed).length ||
    Object.keys(fields).some(
      (k) => !Object.hasOwn(allowed, k) || fields[k]!.length > 2000,
    ) ||
    fields.contact_phone!.length > 50
  )
    return null;
  const source = document as { panels: Record<string, unknown>[] };
  const panels = source.panels.map((p, i) => {
    if (i >= 30) return p;
    const k = 'panel_' + (i + 1) + '_';
    const quantity = fields[k + 'quantity']!;
    if (!/^[1-9]\d{0,4}$/.test(quantity) || Number(quantity) > 10000)
      return null;
    const innerLaminate = fields[k + 'inner_laminate'];
    return {
      ...p,
      item: fields[k + 'item'],
      panel: fields[k + 'panel'],
      quantity: Number(quantity),
      innerLaminate,
      outerLaminate: p.matchLaminateSides
        ? innerLaminate === p.innerLaminate
          ? p.outerLaminate
          : innerLaminate
        : fields[k + 'outer_laminate'],
    };
  });
  if (panels.includes(null)) return null;
  return {
    ...document,
    projectName: fields.title,
    customerName: fields.customer_name,
    projectCode: fields.project_code,
    contactPhone: fields.contact_phone,
    siteAddress: fields.site_address,
    panels,
  };
}
