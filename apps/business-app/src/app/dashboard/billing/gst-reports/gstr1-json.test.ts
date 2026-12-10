import { describe, expect, it } from 'vitest';
import type { GstFilingDocument } from '@business-os/database/gst-templates';
import { buildGstr1Json, gstr1Readiness } from './gstr1-json';

const document: GstFilingDocument = {
  number: 'INV-1',
  kind: 'sales_invoice',
  documentType: 'tax_invoice',
  date: '2026-12-10',
  placeOfSupply: '36',
  partyName: 'Client',
  partyGstin: '36ABCDE1234F1Z5',
  partyState: '36',
  supplierName: 'Propulse',
  supplierGstin: '36PQRST1234F1Z5',
  reverseCharge: false,
  taxTreatment: 'taxable',
  exemptionCode: null,
  itcEligibility: 'not_applicable',
  gstr2bStatus: 'not_applicable',
  gstr2bPeriod: null,
  itcPeriod: null,
  taxable: 1000,
  cgst: 90,
  sgst: 90,
  igst: 0,
  discount: 0,
  total: 1180,
  lines: [
    {
      description: 'Interior service',
      hsnSac: '9954',
      unit: 'service',
      quantity: 1,
      unitPrice: 1000,
      discount: 0,
      gstRate: 18,
      taxable: 1000,
      cgst: 90,
      sgst: 90,
      igst: 0,
      total: 1180,
    },
  ],
};
const profile = {
  legalName: 'Propulse',
  address: 'Hyderabad',
  stateCode: '36',
  gstin: '36PQRST1234F1Z5' as const,
  authorizedSignatory: 'Ravi',
};
const settings = {
  filingFrequency: 'monthly' as const,
  hsnDigits: 4 as const,
};
const turnover = {
  priorYearTurnover: 1000000,
  currentYearTurnover: 200000,
};

describe('GSTR-1 offline upload JSON', () => {
  it('puts registered taxable supplies in B2B and creates HSN and document tables', () => {
    const json = buildGstr1Json(profile, turnover, [document], '2026-12');
    expect(json.fp).toBe('122026');
    expect(json.b2b[0]).toEqual(
      expect.objectContaining({ ctin: document.partyGstin }),
    );
    expect(json.hsn.hsn_b2b[0]).toEqual(
      expect.objectContaining({ hsn_sc: '9954', uqc: 'NA' }),
    );
    expect(json.doc_issue.doc_det[0]!.docs[0]!.net_issue).toBe(1);
  });
  it('blocks download when HSN/SAC or business GST registration is missing', () => {
    const result = gstr1Readiness({ ...profile, gstin: null }, settings, [
      { ...document, lines: [{ ...document.lines[0]!, hsnSac: '' }] },
    ]);
    expect(result.errors.join(' ')).toMatch(/GSTIN/);
    expect(result.errors.join(' ')).toMatch(/HSN/);
  });
  it('reports a pure-labour residential bill as exempt outward supply', () => {
    const exempt = {
      ...document,
      documentType: 'bill_of_supply' as const,
      partyGstin: null,
      taxTreatment: 'exempt' as const,
      exemptionCode: 'pure_labour_single_residential_entry_11' as const,
      taxable: 1000,
      cgst: 0,
      sgst: 0,
      total: 1000,
      lines: [
        {
          ...document.lines[0]!,
          hsnSac: '9954',
          gstRate: 0,
          taxable: 1000,
          cgst: 0,
          sgst: 0,
          total: 1000,
        },
      ],
    };
    const json = buildGstr1Json(profile, turnover, [exempt], '2026-12');
    expect(json.exemp.exptd_supplies.intra_unreg).toBe(1000);
    expect(json.b2b).toHaveLength(0);
  });
});
