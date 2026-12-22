import { it, expect } from 'vitest';
import type { GstFilingDocument } from '@business-os/database/gst-templates';
import { filingCsv } from '../app/dashboard/billing/gst-reports/filing-csv';
import {
  savedGstWindow,
  validGstDates,
} from '../app/dashboard/finance/gst-window';
const row = (date: string, number: string) =>
  ({
    date,
    number,
    partyName: '=SUM(1)',
    lines: [],
  }) as unknown as GstFilingDocument;
const data = {
  gstInvalid: false,
  gstFrom: '2026-03-01',
  gstTo: '2026-03-22',
  gstReports: {
    sales: [
      row('2026-03-01', 'old'),
      row('2026-03-05', 'begin'),
      row('2026-03-10', 'end'),
    ],
    purchases: [row('2026-03-08', 'bill'), row('2026-03-11', 'later')],
  },
};
const params = new URLSearchParams({ from: '2026-03-05', to: '2026-03-10' });
it('selects both endpoints and leaves synchronized rows untouched', () => {
  const selected = savedGstWindow(data, params);
  expect(selected.gstReports?.sales.map((r) => r.number)).toEqual([
    'begin',
    'end',
  ]);
  expect(selected.gstReports?.purchases.map((r) => r.number)).toEqual(['bill']);
  expect(data.gstReports.sales).toHaveLength(3);
  const csv = filingCsv(selected.gstReports!.sales, 'summary');
  expect(csv).toContain("'=SUM(1)");
  expect(csv).not.toContain('"old"');
});
it.each([
  'from=2026-02-28',
  'to=2026-03-23',
  'from=2026-02-30',
  'to=2026-03-01&from=2026-03-10',
])('never returns partial or invalid results for %s', (query) => {
  expect(
    savedGstWindow(data, new URLSearchParams(query)).gstReports,
  ).toBeNull();
});
it('distinguishes zero activity from an unavailable register', () => {
  const empty = new URLSearchParams('from=2026-03-20&to=2026-03-21');
  expect(savedGstWindow(data, empty).gstReports).toEqual({
    sales: [],
    purchases: [],
  });
  expect(
    savedGstWindow({ ...data, gstReports: null }, params).gstReports,
  ).toBeNull();
  expect(
    savedGstWindow({ ...data, gstInvalid: true }, params).gstReports,
  ).toBeNull();
});
it('uses the same maximum reporting interval including leap years', () => {
  expect(validGstDates('2024-01-01', '2025-01-01')).toBe(true);
  expect(validGstDates('2024-01-01', '2025-01-02')).toBe(false);
});
