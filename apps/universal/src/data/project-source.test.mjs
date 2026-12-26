import assert from 'node:assert/strict';
import test from 'node:test';
import {
  customerLink,
  projectQuotationId,
  projectSource,
} from './project-source.ts';

const customer = {
  id: 'customer-1',
  data: { display_name: 'Customer A', phone: 'private' },
  confirmation: 'local-draft',
  revision: 4,
};
const quote = {
  id: 'working-quotation',
  revision: 7,
  data: {
    ...customerLink(customer),
    mode: 'construction',
    title: 'Villa',
  },
};

test('project draft pins the selected quotation and customer revisions', () => {
  const project = projectSource(quote, customer, '3564000.00');
  assert.equal(project.quotationRevision, 7);
  assert.equal(project.customerRevision, 4);
  assert.equal(project.estimateBeforeTax, '3564000.00');
  assert.equal(project.phone, undefined);
  assert.equal(projectQuotationId('project-working-quotation'), quote.id);
  assert.equal(projectQuotationId('project-invalid'), null);
});

test('rejects stale or different customers even if names match', () => {
  for (const patch of [
    { id: 'customer-2' },
    { revision: 5 },
    { confirmation: 'server' },
    { data: { display_name: '' } },
  ])
    assert.throws(() => projectSource(quote, { ...customer, ...patch }, '15'));
});

test('rejects invalid source references and non-positive estimates', () => {
  for (const amount of ['0', '-1', 'NaN', ''])
    assert.throws(() => projectSource(quote, customer, amount));
  assert.throws(() => projectSource({ ...quote, id: 'bad' }, customer, '1'));
});
