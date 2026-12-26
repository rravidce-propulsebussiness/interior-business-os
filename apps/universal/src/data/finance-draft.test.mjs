import assert from 'node:assert/strict';
import test from 'node:test';
import { financeFields, reviewFinance } from './finance-draft.ts';

const draft = {
  document_number: 'D-01',
  partyName: 'Test party',
  date: '2028-02-29',
  description: 'Floor tiles',
  amount: '99999.99',
  tax: '0.01',
};

test('invoice and expense previews add exact paise and exclude private keys', () => {
  for (const moduleKey of ['finance', 'expenses']) {
    const result = reviewFinance(moduleKey, { ...draft, secret: 'private' });
    assert.equal(result.total, 'INR 1,00,000.00');
    assert.ok(result.document.title.endsWith('draft'));
    assert.ok(!JSON.stringify(result.document).includes('private'));
  }
});

test('invalid or incomplete drafts cannot produce documents', () => {
  for (const change of [
    { amount: '1e4' },
    { amount: '1234567890123' },
    { amount: '0.00' },
    { amount: '0.001' },
    { tax: '-2' },
    { tax: '' },
    { date: '2027-02-29' },
    { partyName: '   ' },
  ]) {
    const result = reviewFinance('expenses', { ...draft, ...change });
    assert.equal(result.document, null);
    assert.equal(result.total, null);
    assert.ok(result.issues[Object.keys(change)[0]]);
  }
});

test('payment drafts require method and direction and never add tax', () => {
  const payment = { ...draft, direction: 'Incoming', payment_method: 'UPI' };
  assert.equal(reviewFinance('payments', draft).document, null);
  assert.equal(reviewFinance('payments', payment).total, 'INR 99,999.99');
  assert.equal(
    reviewFinance('payments', { ...payment, direction: 'posted' }).document,
    null,
  );
  assert.deepEqual(financeFields('gst'), []);
  assert.equal(reviewFinance('salaries', payment), null);
});
