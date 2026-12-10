import { describe, expect, it } from 'vitest';
import { parseGstr2bJson } from './gstr2b';

describe('GSTR-2B JSON parser', () => {
  it('normalizes portal B2B invoices and sums item tax values', () => {
    const rows = parseGstr2bJson({
      data: {
        docdata: {
          b2b: [
            {
              ctin: '36ABCDE1234F1Z5',
              trdnm: 'Steel Supplier',
              inv: [
                {
                  inum: 'SS-42',
                  dt: '10-12-2026',
                  val: 1180,
                  itcavl: 'Y',
                  items: [
                    { txval: 1000, camt: 90, samt: 90, iamt: 0, csamt: 0 },
                  ],
                },
              ],
            },
          ],
        },
      },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        supplierGstin: '36ABCDE1234F1Z5',
        invoiceNumber: 'SS-42',
        invoiceDate: '2026-12-10',
        taxable: 1000,
        cgst: 90,
        sgst: 90,
        total: 1180,
        itcAvailable: true,
      }),
    ]);
  });
  it('rejects files without B2B supplier invoices', () => {
    expect(() => parseGstr2bJson({ data: { docdata: {} } })).toThrow(/No B2B/);
  });
});
