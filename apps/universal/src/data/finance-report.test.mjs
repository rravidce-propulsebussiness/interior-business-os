import assert from 'node:assert/strict';
import test from 'node:test';
import { financeReport } from './finance-report.ts';

function entry(index, patch = {}) {
  return {
    id: 'financial-' + String(index).padStart(3, '0'),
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

test('rejects pages that go backwards across the report cursor', async () => {
  const first = Array.from({ length: 50 }, (_, index) => entry(index + 1));
  const store = source({ finance: [...first, entry(0)] });
  await assert.rejects(
    financeReport(store, () => true),
    /Invalid report cursor/,
  );
});

test('inclusive report dates match the exported period', async () => {
  const store = source({
    expenses: [
      entry(1, { date: '2028-02-28' }),
      entry(2),
      entry(3, { date: '2028-03-01' }),
      entry(4, { date: '2028-03-02' }),
      entry(5, { date: 'unknown' }),
    ],
  });
  const read = (from, to) => financeReport(store, () => true, from, to);
  const report = await read('2028-02-29', '2028-03-01');
  assert.equal(report.range, '2028-02-29 through 2028-03-01');
  assert.deepEqual(report.rows[1], ['Expenses', '2', 'INR 0.22']);
  assert.equal(report.excluded, 1);
  assert.equal((await read('', '2028-02-28')).rows[1][1], '1');
  assert.equal((await read('2028-03-02', '')).rows[1][1], '1');
  await assert.rejects(read('2027-02-29', ''));
  await assert.rejects(read('2028-03-01', '2028-02-29'));
});

test('net payments use only valid in-range drafts', async () => {
  const cash = { payment_method: 'Cash', direction: 'Incoming' };
  const out = { ...cash, direction: 'Outgoing' };
  const store = source({
    expenses: [entry(1)],
    finance: [entry(2)],
    payments: [
      entry(1, cash),
      entry(2, { ...out, amount: '0.11' }),
      entry(3, { ...out, payment_method: 'UPI', amount: '1250.01' }),
      entry(4, { ...cash, date: '2028-03-01' }),
      entry(5, { ...out, payment_method: 'invalid' }),
    ],
  });
  const report = await financeReport(store, () => true, '', '2028-02-29');
  assert.equal(report.excluded, 1);
  assert.equal(report.netPayments, 'INR -1,250.02');
  assert.deepEqual(report.methods, [
    ['Cash', 'INR 0.10', 'INR 0.11', 'INR -0.01'],
    ['UPI', 'INR 0.00', 'INR 1,250.01', 'INR -1,250.01'],
  ]);
});

test('party filters apply across pages without including other parties', async () => {
  const store = source({
    expenses: [
      ...Array.from({ length: 50 }, (_, i) => entry(i)),
      entry(50, { partyName: 'Sahyadri Timber', amount: '10' }),
      entry(51, { partyName: 'Sahyadri Timber', date: '2028-03-01' }),
      entry(52, { partyName: 'Others', amount: '' }),
    ],
    payments: [
      entry(1, {
        partyName: 'Sahyadri Timber',
        direction: 'Outgoing',
        payment_method: 'UPI',
        amount: '3.25',
      }),
    ],
  });
  const report = await financeReport(
    store,
    () => true,
    '',
    '2028-02-29',
    ' Timber ',
  );
  assert.equal(report.partyFilter, 'Timber');
  assert.equal(report.excluded, 0);
  assert.deepEqual(report.rows[1], ['Expenses', '1', 'INR 10.01']);
  assert.equal(report.netPayments, 'INR -3.25');
});
