import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeFinanceDirectory,
  decodeFinanceDocument,
  filterFinanceDocuments,
} from './finance-directory.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const inv = {
  id: id(10),
  number: 'INV-2026-001',
  partyName: 'Sharma Family',
  date: '2026-12-10',
  total: 250000,
  status: 'issued',
};
const bill = {
  id: id(11),
  number: null,
  partyName: 'Steel Vendor',
  date: '2026-12-12',
  total: 80000,
  status: 'recorded',
};

const env = (tab, rows) => ({
  mobileScope: scope.userId + ':' + scope.organizationId,
  version: 'd'.repeat(64),
  options: {
    module: tab === 'invoices' ? 'finance' : 'expenses',
    props: { tab, [tab === 'invoices' ? 'invoiceRows' : 'expenseRows']: rows },
  },
});

test('decodes invoices and expenses separately and rejects mismatched tabs', () => {
  const sales = decodeFinanceDirectory(
    env('invoices', [inv]),
    scope,
    'invoices',
  );
  assert.deepEqual(sales.rows, [inv]);
  const bills = decodeFinanceDirectory(
    env('expenses', [bill]),
    scope,
    'expenses',
  );
  assert.deepEqual(bills.rows, [bill]);
  assert.throws(() =>
    decodeFinanceDirectory(env('expenses', [bill]), scope, 'invoices'),
  );
  assert.throws(() =>
    decodeFinanceDirectory(
      env('invoices', [inv]),
      { ...scope, organizationId: id(99) },
      'invoices',
    ),
  );
  assert.throws(() =>
    decodeFinanceDirectory(env('invoices', [inv, inv]), scope, 'invoices'),
  );
  assert.throws(() => decodeFinanceDocument({ ...inv, total: NaN }));
  assert.throws(() => decodeFinanceDocument({ ...inv, id: 'bad' }));
});

test('filters finance documents locally by query and status', () => {
  assert.deepEqual(filterFinanceDocuments([inv, bill], 'sharma 001'), [inv]);
  assert.deepEqual(filterFinanceDocuments([inv, bill], 'vendor', 'recorded'), [
    bill,
  ]);
  assert.deepEqual(filterFinanceDocuments([inv, bill], 'vendor', 'issued'), []);
});
