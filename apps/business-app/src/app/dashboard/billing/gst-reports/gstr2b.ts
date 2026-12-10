import type { Gstr2bImportRow } from '@business-os/database/gst-compliance';

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
const list = (value: unknown) => (Array.isArray(value) ? value : []);
const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const amount = (value: unknown) => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number >= 0
    ? Math.round(number * 100) / 100
    : 0;
};
function date(value: unknown) {
  const raw = text(value).trim();
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw);
  const iso = dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : raw;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(iso) ||
    Number.isNaN(Date.parse(iso)) ||
    new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) !== iso
  )
    throw new Error('GSTR-2B contains an invalid invoice date.');
  return iso;
}
function pick(source: JsonObject, ...keys: string[]) {
  for (const key of keys) if (source[key] !== undefined) return source[key];
  return undefined;
}

/** Normalizes the GST portal GSTR-2B JSON without trusting its numeric fields. */
export function parseGstr2bJson(input: unknown): Gstr2bImportRow[] {
  const root = object(input);
  if (!root) throw new Error('Select a GST portal GSTR-2B JSON file.');
  const data = object(root.data) ?? root;
  const docdata = object(data.docdata) ?? object(root.docdata) ?? data;
  const suppliers = [...list(docdata.b2b), ...list(docdata.b2ba)];
  if (!suppliers.length)
    throw new Error(
      'No B2B supplier invoices were found in this GSTR-2B file.',
    );
  const rows: Gstr2bImportRow[] = [];
  for (const supplierValue of suppliers) {
    const supplier = object(supplierValue);
    if (!supplier) continue;
    const supplierGstin = text(pick(supplier, 'ctin', 'gstin')).toUpperCase();
    const supplierName = text(pick(supplier, 'trdnm', 'lgnm', 'sup_name'));
    for (const invoiceValue of list(pick(supplier, 'inv', 'invoices'))) {
      const invoice = object(invoiceValue);
      if (!invoice) continue;
      const items = list(pick(invoice, 'items', 'itms'));
      const totals = items.reduce(
        (sum, itemValue) => {
          const item = object(itemValue) ?? {};
          const detail = object(item.itm_det) ?? item;
          sum.taxable += amount(pick(detail, 'txval', 'taxable_value'));
          sum.cgst += amount(pick(detail, 'camt', 'cgst'));
          sum.sgst += amount(pick(detail, 'samt', 'sgst'));
          sum.igst += amount(pick(detail, 'iamt', 'igst'));
          sum.cess += amount(pick(detail, 'csamt', 'cess'));
          return sum;
        },
        { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0 },
      );
      const row = {
        supplierGstin,
        supplierName,
        invoiceNumber: text(pick(invoice, 'inum', 'inv_num')).trim(),
        invoiceDate: date(pick(invoice, 'dt', 'idt', 'inv_date')),
        taxable: amount(pick(invoice, 'txval', 'taxable')) || totals.taxable,
        cgst: amount(pick(invoice, 'camt', 'cgst')) || totals.cgst,
        sgst: amount(pick(invoice, 'samt', 'sgst')) || totals.sgst,
        igst: amount(pick(invoice, 'iamt', 'igst')) || totals.igst,
        cess: amount(pick(invoice, 'csamt', 'cess')) || totals.cess,
        total: amount(pick(invoice, 'val', 'total', 'inv_value')),
        itcAvailable: ['Y', 'YES', 'TRUE'].includes(
          text(pick(invoice, 'itcavl', 'itc_available')).toUpperCase(),
        ),
      } satisfies Gstr2bImportRow;
      if (
        !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
          row.supplierGstin,
        ) ||
        !row.invoiceNumber ||
        row.invoiceNumber.length > 40
      )
        throw new Error(
          'GSTR-2B contains an invalid supplier or invoice number.',
        );
      if (!row.total)
        row.total = row.taxable + row.cgst + row.sgst + row.igst + row.cess;
      rows.push(row);
    }
  }
  if (rows.length > 10_000)
    throw new Error('GSTR-2B has more than 10,000 invoices; split the import.');
  return rows;
}
