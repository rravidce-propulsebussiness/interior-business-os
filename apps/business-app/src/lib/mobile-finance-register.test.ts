import { describe, expect, it } from 'vitest';
import { filterFinanceRegister } from '../app/dashboard/finance/register';
const now = new Date('2026-01-03T10:00:00Z');
const invoice = {
  number: 'SG/42',
  date: '2026-01-01',
  total: 25.5,
  status: 'issued',
  partyName: 'Blue Homes',
  href: '/dashboard/billing/a',
};
const data = {
  invoiceRows: [
    invoice,
    { ...invoice, date: '2025-11-01', total: 50, partyName: 'Oak' },
    { ...invoice, date: '2025-02-01', total: 30 },
    { ...invoice, date: '2025-01-31', total: 100 },
    { ...invoice, total: 700, status: 'draft' },
    {
      ...invoice,
      total: 900,
      number: 'P-1',
      href: '/dashboard/finance/invoices/1/pdf',
      partyName: 'Project advance · Proforma',
    },
  ],
  expenseRows: [
    { ...invoice, number: null, status: 'recorded', partyName: 'Sand supply' },
    { ...invoice, status: 'draft', total: 999 },
    { ...invoice, date: '2024-12-31', status: 'recorded', total: 600 },
  ],
  acceptedOrders: [
    { productName: 'Cement', sellerName: 'Alpha store' },
    { productName: 'Steel', sellerName: 'Beta' },
  ],
};
describe('shared finance registers', () => {
  it.each([
    ['month', 25.5],
    ['quarter', 75.5],
    ['year', 105.5],
    ['all', 205.5],
    ['unknown', 205.5],
  ] as const)(
    'applies %s to issued invoices excluding drafts and advances',
    (period, expected) => {
      const result = filterFinanceRegister(
        data,
        { period, q: '  Missing  ' },
        now,
      );
      expect(result.invoiceRows).toEqual([]);
      expect(result.issuedTotal).toBe(expected);
    },
  );
  it('retains period totals and trims search without modifying the stored rows', () => {
    const result = filterFinanceRegister(
      data,
      { period: 'month', q: '  SAND  ' },
      now,
    );
    expect(result.q).toBe('sand');
    expect(result.expenseRows).toEqual([data.expenseRows[0]]);
    expect(result.recordedTotal).toBe(25.5);
    expect(result.billCount).toBe(2);
    expect(data.expenseRows).toHaveLength(3);
    expect(filterFinanceRegister(data, {}, now).recordedTotal).toBe(625.5);
  });
  it('supports both supplier and product search and never invents rows', () => {
    expect(
      filterFinanceRegister(data, { q: 'STORE' }, now).acceptedOrders,
    ).toEqual([data.acceptedOrders[0]]);
    expect(
      filterFinanceRegister(data, { q: 'steel' }, now).acceptedOrders,
    ).toEqual([data.acceptedOrders[1]]);
    expect(
      filterFinanceRegister(
        { ...data, acceptedOrders: [] },
        { q: 'steel' },
        now,
      ).acceptedOrders,
    ).toEqual([]);
  });
  it('preserves proforma search and bounds search strings', () => {
    expect(
      filterFinanceRegister(
        data,
        { q: 'Project advance proforma' },
        now,
      ).invoiceRows.map((row) => row.number),
    ).toEqual(['P-1']);
    expect(
      filterFinanceRegister(data, { q: 'x'.repeat(120) }, now).q,
    ).toHaveLength(80);
  });
});
