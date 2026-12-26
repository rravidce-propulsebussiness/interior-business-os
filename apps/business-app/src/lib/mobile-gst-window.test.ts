import { expect, it, vi } from 'vitest';
import type { GstFilingDocument } from '@business-os/database/gst-templates';
import {
  loadSavedGst,
  savedGstWindow,
} from '../app/dashboard/finance/gst-window';
const first = '2024-03-01',
  today = '2024-03-18';
const row = (date: string) => ({ date }) as GstFilingDocument;
const base = { gstFrom: first, gstTo: today, gstInvalid: false };
it('retains month-to-date defaults and selects earlier offline periods across leap day', async () => {
  const saved = {
    ...base,
    ...(await loadSavedGst(first, today, async () => ({
      sales: [row('2024-02-29'), row(first)],
      purchases: [row('2024-02-01')],
    }))),
  };
  expect(saved.gstSavedFrom).toBe('2023-04-01');
  expect(savedGstWindow(saved, new URLSearchParams()).gstReports).toEqual({
    sales: [row(first)],
    purchases: [],
  });
  const feb = savedGstWindow(
    saved,
    new URLSearchParams('from=2024-02-01&to=2024-02-29'),
  );
  expect(feb.gstReports).toEqual({
    sales: [row('2024-02-29')],
    purchases: [row('2024-02-01')],
  });
  expect(feb.gstCoverage).toEqual({ from: '2023-04-01', to: today });
  expect(
    savedGstWindow(saved, new URLSearchParams('from=2023-03-31')).gstReports,
  ).toBeNull();
  expect(
    savedGstWindow(
      { ...base, gstReports: saved.gstReports },
      new URLSearchParams('from=2024-02-01'),
    ).gstReports,
  ).toBeNull();
});
it('retries refused periods only for the current month and propagates denial', async () => {
  const read = vi.fn(async (start: string) => {
    if (start !== first) throw Error('split period');
    return { sales: [], purchases: [] };
  });
  expect((await loadSavedGst(first, today, read)).gstSavedFrom).toBe(first);
  expect(read.mock.calls).toEqual([['2023-04-01'], [first]]);
  await expect(
    loadSavedGst(first, today, async () => {
      throw Error('denied');
    }),
  ).rejects.toThrow('denied');
});
it('drops older oversized workpapers without truncating either current register', async () => {
  const reports = {
    sales: [
      { date: '2024-02-01', notes: 'x'.repeat(3 * 1024 * 1024) },
      { date: first, notes: 'saved' },
    ],
    purchases: [{ date: today, notes: 'paid' }],
  };
  expect(await loadSavedGst(first, today, async () => reports)).toEqual({
    gstSavedFrom: first,
    gstReports: { sales: reports.sales.slice(1), purchases: reports.purchases },
  });
});
