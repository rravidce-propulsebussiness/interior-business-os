import assert from 'node:assert/strict';
import test from 'node:test';
import { financeReport } from './finance-report.ts';

function entry(index, patch = {}) {
  return {
    id: 'financial-' + index,
    data: {
      date: '2028-02-29',
      document_number: 'D-' + index,
      partyName: 'Test',
      description: 'Draft',
      amount: '0.10',
      tax: '0.01',
      ...patch,
    },
  };
}

function source(rows) {
  return {
    mode: 'fixture',
    can: () => true,
    async listDrafts(module, { after, limit }) {
      const items = rows[module] ?? [];
      const start = items.findIndex((item) => item.id === after) + 1;
      return items.slice(start, start + limit);
    },
  };
}

test('reads every draft page and separates payments from invoices', async () => {
  const store = source({
    finance: Array.from({ length: 101 }, (_, i) => entry(i)),
    expenses: [entry(1), entry(2, { amount: '' })],
    payments: [
      entry(1, { direction: 'Incoming', payment_method: 'Cash' }),
      entry(2, { direction: 'Outgoing', payment_method: 'UPI', amount: '2' }),
    ],
  });
  const report = await financeReport(store, () => true);
  assert.equal(report.excluded, 1);
  assert.deepEqual(report.rows, [
    ['Invoices', '101', 'INR 11.11'],
    ['Expenses', '1', 'INR 0.11'],
    ['Incoming', '1', 'INR 0.10'],
    ['Outgoing', '1', 'INR 2.00'],
  ]);
});

test('permission loss and owner changes reject partial reports', async () => {
  const store = source({});
  store.can = (_, key) => key !== 'payments';
  await assert.rejects(financeReport(store, () => true));
  store.can = () => true;
  let active = true;
  store.listDrafts = async () => {
    active = false;
    return [entry(1)];
  };
  await assert.rejects(financeReport(store, () => active));
});

test('repeated IDs and unsafe sums cannot produce a report', async () => {
  const large = Array.from({ length: 100 }, (_, i) =>
    entry(i, { amount: '999999999999.99' }),
  );
  for (const finance of [[entry(1), entry(1)], large])
    await assert.rejects(financeReport(source({ finance }), () => true));
});
