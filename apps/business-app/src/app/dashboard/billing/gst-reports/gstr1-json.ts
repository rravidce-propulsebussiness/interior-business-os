import type { GstBusinessProfile } from '@business-os/database/gst';
import type {
  GstComplianceSettings,
  GstTurnoverSummary,
} from '@business-os/database/gst-compliance';
import type {
  GstFilingDocument,
  GstFilingLine,
} from '@business-os/database/gst-templates';

export type Gstr1Readiness = { errors: string[]; warnings: string[] };
const round = (value: number) => Math.round(Number(value) * 100) / 100;
const dmy = (iso: string) => iso.split('-').reverse().join('-');
const supplyType = (sellerState: string, pos: string) =>
  sellerState === pos ? 'INTRA' : 'INTER';
const uqc = (unit: string) => {
  const normalized = unit
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  const codes: Record<string, string> = {
    each: 'NOS',
    number: 'NOS',
    numbers: 'NOS',
    nos: 'NOS',
    piece: 'PCS',
    pieces: 'PCS',
    pcs: 'PCS',
    sheet: 'NOS',
    sheets: 'NOS',
    sqft: 'SQF',
    squarefeet: 'SQF',
    sqm: 'SQM',
    squaremeter: 'SQM',
    meter: 'MTR',
    metre: 'MTR',
    mtr: 'MTR',
    kg: 'KGS',
    kgs: 'KGS',
    kilogram: 'KGS',
    litre: 'LTR',
    liter: 'LTR',
    box: 'BOX',
    set: 'SET',
    pack: 'PAC',
    roll: 'ROL',
  };
  return codes[normalized] ?? 'OTH';
};
const invoiceItems = (doc: GstFilingDocument) =>
  doc.lines.map((line, index) => ({
    num: index + 1,
    itm_det: {
      txval: round(line.taxable),
      rt: round(line.gstRate),
      ...(line.igst ? { iamt: round(line.igst) } : {}),
      ...(line.cgst ? { camt: round(line.cgst) } : {}),
      ...(line.sgst ? { samt: round(line.sgst) } : {}),
      csamt: 0,
    },
  }));
const invoice = (doc: GstFilingDocument) => ({
  inum: doc.number,
  idt: dmy(doc.date),
  val: round(doc.total),
  pos: doc.placeOfSupply,
  rchrg: doc.reverseCharge ? 'Y' : 'N',
  inv_typ: 'R',
  itms: invoiceItems(doc),
});
const b2clInvoice = (doc: GstFilingDocument) => ({
  inum: doc.number,
  idt: dmy(doc.date),
  val: round(doc.total),
  itms: invoiceItems(doc),
});

export function gstr1Readiness(
  profile: GstBusinessProfile | null,
  settings: GstComplianceSettings,
  documents: GstFilingDocument[],
): Gstr1Readiness {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!profile?.gstin)
    errors.push('Add the business GSTIN in Billing profile.');
  if (!profile?.stateCode)
    errors.push('Add the GST registration state in Billing profile.');
  const seen = new Set<string>();
  for (const doc of documents) {
    if (seen.has(doc.number))
      errors.push(`Duplicate invoice number ${doc.number}.`);
    seen.add(doc.number);
    if (doc.taxTreatment === 'taxable' && !doc.lines.length)
      errors.push(`${doc.number}: add at least one taxable line.`);
    if (doc.partyGstin && !doc.partyGstin.startsWith(doc.partyState))
      errors.push(`${doc.number}: customer GSTIN and state do not match.`);
    for (const line of doc.lines) {
      const hsn = line.hsnSac.replace(/\s/g, '');
      if (!/^\d+$/.test(hsn) || hsn.length < settings.hsnDigits)
        errors.push(
          `${doc.number}: HSN/SAC ${line.hsnSac || 'missing'} needs at least ${settings.hsnDigits} digits.`,
        );
      if (doc.taxTreatment === 'taxable' && Number(line.gstRate) <= 0)
        errors.push(
          `${doc.number}: a taxable line cannot use 0% GST; classify it as nil-rated or exempt instead.`,
        );
    }
  }
  if (!documents.length)
    errors.push(
      'No issued sales documents exist for this month. If there was truly no outward supply, file a Nil return on the GST portal.',
    );
  return { errors: [...new Set(errors)], warnings };
}

function hsnData(documents: GstFilingDocument[], registered: boolean) {
  const groups = new Map<
    string,
    {
      line: GstFilingLine;
      taxable: number;
      cgst: number;
      sgst: number;
      igst: number;
      total: number;
      qty: number;
    }
  >();
  for (const doc of documents.filter(
    (item) => Boolean(item.partyGstin) === registered,
  )) {
    for (const line of doc.lines) {
      const key = `${line.hsnSac}|${line.unit}|${line.gstRate}`;
      const current = groups.get(key) ?? {
        line,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        total: 0,
        qty: 0,
      };
      current.taxable += line.taxable;
      current.cgst += line.cgst;
      current.sgst += line.sgst;
      current.igst += line.igst;
      current.total += line.total;
      current.qty += line.quantity;
      groups.set(key, current);
    }
  }
  return [...groups.values()].map((group, index) => ({
    hsn_sc: group.line.hsnSac,
    num: index + 1,
    desc: group.line.description.slice(0, 30),
    uqc: group.line.hsnSac.startsWith('99') ? 'NA' : uqc(group.line.unit),
    qty: group.line.hsnSac.startsWith('99') ? 0 : round(group.qty),
    val: round(group.total),
    txval: round(group.taxable),
    rt: round(group.line.gstRate),
    iamt: round(group.igst),
    camt: round(group.cgst),
    samt: round(group.sgst),
    csamt: 0,
  }));
}

/** Builds a GST Offline Tool upload JSON. It never submits or files a return. */
export function buildGstr1Json(
  profile: GstBusinessProfile & { gstin: string },
  turnover: GstTurnoverSummary,
  documents: GstFilingDocument[],
  period: string,
) {
  const taxable = documents.filter((doc) => doc.taxTreatment === 'taxable');
  const b2bMap = new Map<string, GstFilingDocument[]>();
  const b2clMap = new Map<string, GstFilingDocument[]>();
  const b2csMap = new Map<
    string,
    { txval: number; igst: number; cgst: number; sgst: number }
  >();
  for (const doc of taxable) {
    if (doc.partyGstin) {
      b2bMap.set(doc.partyGstin, [...(b2bMap.get(doc.partyGstin) ?? []), doc]);
    } else if (
      supplyType(profile.stateCode, doc.placeOfSupply) === 'INTER' &&
      doc.total > 100_000
    ) {
      b2clMap.set(doc.placeOfSupply, [
        ...(b2clMap.get(doc.placeOfSupply) ?? []),
        doc,
      ]);
    } else {
      for (const line of doc.lines) {
        const key = `${doc.placeOfSupply}|${line.gstRate}`;
        const value = b2csMap.get(key) ?? {
          txval: 0,
          igst: 0,
          cgst: 0,
          sgst: 0,
        };
        value.txval += line.taxable;
        value.igst += line.igst;
        value.cgst += line.cgst;
        value.sgst += line.sgst;
        b2csMap.set(key, value);
      }
    }
  }
  const exempt = (treatment: GstFilingDocument['taxTreatment']) => {
    const value = {
      inter_reg: 0,
      intra_reg: 0,
      inter_unreg: 0,
      intra_unreg: 0,
    };
    for (const doc of documents.filter(
      (item) => item.taxTreatment === treatment,
    )) {
      const key =
        `${supplyType(profile.stateCode, doc.placeOfSupply).toLowerCase()}_${doc.partyGstin ? 'reg' : 'unreg'}` as keyof typeof value;
      value[key] += doc.taxable;
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, amount]) => [key, round(amount)]),
    );
  };
  const first = documents[0]?.number ?? '0';
  const last = documents.at(-1)?.number ?? '0';
  const fp = period.slice(5, 7) + period.slice(0, 4);
  return {
    version: 'GST3.2.4',
    hash: 'hash',
    gstin: profile.gstin,
    fp,
    gt: round(turnover.priorYearTurnover),
    cur_gt: round(turnover.currentYearTurnover),
    b2b: [...b2bMap].map(([ctin, docs]) => ({ ctin, inv: docs.map(invoice) })),
    b2cl: [...b2clMap].map(([pos, docs]) => ({
      pos,
      inv: docs.map(b2clInvoice),
    })),
    b2cs: [...b2csMap].map(([key, value]) => {
      const [pos, rate] = key.split('|');
      return {
        sply_ty: supplyType(profile.stateCode, pos!),
        typ: 'OE',
        pos,
        rt: Number(rate),
        txval: round(value.txval),
        iamt: round(value.igst),
        camt: round(value.cgst),
        samt: round(value.sgst),
        csamt: 0,
      };
    }),
    exemp: {
      nil_supplies: exempt('nil_rated'),
      exptd_supplies: exempt('exempt'),
      ngsupplies: exempt('non_gst'),
    },
    hsn: {
      hsn_b2b: hsnData(documents, true),
      hsn_b2c: hsnData(documents, false),
    },
    doc_issue: {
      doc_det: [
        {
          doc_num: 1,
          doc_typ: 'Invoices for outward supply',
          docs: [
            {
              num: 1,
              from: first,
              to: last,
              totnum: documents.length,
              cancel: 0,
              net_issue: documents.length,
            },
          ],
        },
      ],
    },
  };
}
