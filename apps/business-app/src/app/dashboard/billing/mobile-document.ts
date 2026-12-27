import type { GstDocument, GstDocumentRow } from '@business-os/database/gst';

export function billingIndex(rows: GstDocumentRow[], org: string) {
  const index: Record<string, string> = Object.create(null);
  for (const row of rows) {
    if (
      row.organizationId !== org ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(row.id) ||
      index[row.id] ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1
    )
      continue;
    index[row.id] = [row.kind, row.status, row.version].join(':');
  }
  return index;
}
function participant(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const fields = value as Record<string, unknown>;
  return Object.fromEntries(
    ['name', 'address', 'gstin', 'stateCode', 'authorizedSignatory'].map(
      (key) => [key, typeof fields[key] === 'string' ? fields[key] : ''],
    ),
  );
}
export function billingDocument(doc: GstDocument, id: string) {
  if (
    doc.isOwner !== true ||
    doc.id !== id ||
    !Number.isSafeInteger(doc.version) ||
    doc.version < 1 ||
    !Array.isArray(doc.lines) ||
    (doc.kind === 'sales_invoice'
      ? !['issued', 'draft'].includes(doc.status)
      : doc.kind !== 'purchase_bill' ||
        !['recorded', 'draft'].includes(doc.status))
  )
    return null;
  const {
    kind,
    status,
    version,
    number,
    date,
    dueDate,
    documentType,
    partyName,
    partyAddress,
    partyGstin,
    partyState,
    placeOfSupply,
    deliveryAddress,
    reverseCharge,
    notes,
    subtotal,
    discount,
    taxable,
    cgst,
    sgst,
    igst,
    total,
    exemptionCode,
  } = doc;
  return {
    id,
    kind,
    status,
    version,
    number,
    date,
    dueDate,
    documentType,
    partyName,
    partyAddress,
    partyGstin,
    partyState,
    placeOfSupply,
    deliveryAddress,
    reverseCharge,
    notes,
    subtotal,
    discount,
    taxable,
    cgst,
    sgst,
    igst,
    total,
    exemptionCode,
    snapshot: doc.snapshot
      ? {
          issuer: participant(doc.snapshot.issuer),
          party: participant(doc.snapshot.party),
        }
      : null,
    lines: doc.lines.map(
      ({
        description,
        hsnSac,
        unit,
        quantity,
        unitPrice,
        discount,
        gstRate,
        taxable,
        total,
      }) => ({
        description,
        hsnSac,
        unit,
        quantity,
        unitPrice,
        discount,
        gstRate,
        taxable,
        total,
      }),
    ),
  };
}
