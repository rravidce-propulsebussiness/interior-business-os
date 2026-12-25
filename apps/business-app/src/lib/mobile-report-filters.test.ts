import { expect, it } from 'vitest';
import {
  savedReportFilters,
  selectedDates,
} from '../app/dashboard/reports/report-filters';
const today = '2026-04-05';
const data = {
  canProjects: true,
  zone: 'Asia/Kolkata',
  projects: [
    { id: 'a', name: 'Home', status: 'execution' },
    { id: 'b', name: 'Office', status: 'blocked' },
  ],
  documents: [
    { kind: 'sales_invoice', date: '2026-03-31', status: 'issued', total: 900 },
    { kind: 'sales_invoice', date: today, status: 'issued', total: 350 },
    { kind: 'sales_invoice', date: today, status: 'draft', total: 550 },
    {
      kind: 'purchase_bill',
      date: '2026-04-01',
      status: 'recorded',
      total: 120,
    },
    {
      kind: 'purchase_bill',
      date: '2026-04-06',
      status: 'recorded',
      total: 750,
    },
  ],
  insights: [
    { href: '/dashboard/reports/execution?from=old' },
    { href: '/dashboard/work?group=assigned' },
  ],
};
it.each([
  ['today', today],
  ['week', '2026-03-30'],
  ['month', '2026-04-01'],
  ['quarter', '2026-04-01'],
  ['year', '2026-01-01'],
])('computes %s dates using company day', (period, from) => {
  expect(selectedDates(today, { period })).toEqual({ period, from, to: today });
});
it('changes project status and links while keeping company-wide amounts', () => {
  const r = savedReportFilters(
    data,
    { period: 'month', projectId: 'b' },
    today,
  );
  expect(r).toMatchObject({
    totalProjects: 1,
    bucket: { active: 0, onHold: 1 },
    invoiceTotal: 350,
    expenseTotal: 120,
  });
  expect(r?.insights.map((x) => x.href)).toEqual([
    '/dashboard/reports/execution?from=2026-04-01&to=2026-04-05&projectId=b',
    '/dashboard/work?group=assigned',
  ]);
});
it('never falls back to all projects after loss of access', () => {
  expect(savedReportFilters(data, { projectId: 'deleted' }, today)).toBeNull();
  expect(
    savedReportFilters(
      { ...data, canProjects: false },
      { projectId: 'b' },
      today,
    ),
  ).toBeNull();
  expect(
    savedReportFilters({ ...data, documents: null }, {}, today),
  ).toMatchObject({ invoiceTotal: null, expenseTotal: null });
});
it('includes both custom endpoints and rejects impossible or reversed selections', () => {
  const custom = { period: 'custom', from: '2026-03-31', to: '2026-04-01' };
  expect(savedReportFilters(data, custom, today)).toMatchObject({
    invoiceTotal: 900,
    expenseTotal: 120,
  });
  expect(
    savedReportFilters(data, { ...custom, from: '2026-02-30' }, today),
  ).toBeNull();
  expect(
    savedReportFilters(data, { ...custom, from: today }, today),
  ).toBeNull();
});
