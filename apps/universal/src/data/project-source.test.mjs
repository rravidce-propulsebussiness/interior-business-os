import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkProjectLink,
  customerLink,
  projectQuotationId,
  projectSource,
  readProjectSource,
  selectedCustomer,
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

test('local projects pin validated construction payment stage terms', () => {
  const paymentPlan = [
    { id: 'stage-1', name: ' Planning ', percent: '20' },
    { id: 'stage-2', name: 'Handover', percent: '80' },
  ];
  const source = { ...quote, data: { ...quote.data, paymentPlan } };
  const project = projectSource(source, customer, '2160000.00');
  paymentPlan[0].percent = '30';
  assert.deepEqual(project.paymentPlan, [
    { name: 'Planning', percent: '20' },
    { name: 'Handover', percent: '80' },
  ]);
  assert.throws(
    () => projectSource(source, customer, '2160000.00'),
    /add up to 100%/,
  );
  assert.equal(
    projectSource(
      { ...source, data: { ...source.data, mode: 'interior' } },
      customer,
      '2160000.00',
    ).paymentPlan,
    undefined,
  );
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

test('customer draft takes precedence over a previously linked record', async () => {
  const record = { ...customer, confirmation: 'server' };
  const source = { ...quote, data: { ...quote.data, ...customerLink(record) } };
  const result = await readProjectSource(
    {
      getDraft: async (module) => (module === 'quotations' ? source : customer),
      get: async () => assert.fail('Shadowed record must not be read'),
    },
    source.id,
  );
  assert.throws(() => projectSource(result.quote, result.customer, '100'));
});

test('an edit during customer lookup invalidates the selection', async () => {
  let revision = quote.revision;
  const store = {
    getDraft: async (module) => {
      if (module === 'quotations') return { ...quote, revision };
      revision++;
      return customer;
    },
  };
  await assert.rejects(readProjectSource(store, quote.id), /changed/);
});

test('project navigation rejects reassigned quotations in either direction', async () => {
  const project = {
    id: 'project-' + quote.id,
    data: projectSource(quote, customer, '100'),
  };
  let current = { ...quote, revision: quote.revision + 1 };
  let saved = project;
  const store = {
    getDraft: async (module) => (module === 'projects' ? saved : current),
  };
  const linked = (id, mode, reverse = false) =>
    checkProjectLink(store, quote.id, id, mode, reverse);
  assert.ok(await linked(customer.id, 'construction', true));
  current = { ...quote, data: { ...quote.data, customerId: 'another' } };
  assert.equal(await linked('another', 'construction'), false);
  assert.equal(await linked(customer.id, 'construction', true), false);
  current = { ...quote, data: { ...quote.data, mode: 'interior' } };
  assert.equal(await linked(customer.id, 'interior'), false);
  assert.equal(await linked(customer.id, 'construction', true), false);
  saved = null;
  assert.ok(await linked(customer.id, 'interior'));
  assert.equal(await linked(customer.id, 'interior', true), false);
});

test('project source rejects mismatched saved identities and reassignment', async () => {
  const reader = (selected, linked, latest = selected) => {
    let reads = 0;
    return {
      getDraft: async (module) =>
        module === 'quotations' ? (reads++ ? latest : selected) : linked,
      get: async () => null,
    };
  };
  await assert.rejects(
    readProjectSource(reader({ ...quote, id: 'other' }, customer), quote.id),
    /saved customer/,
  );
  await assert.rejects(
    readProjectSource(reader(quote, { ...customer, id: 'other' }), quote.id),
    /Customer unavailable/,
  );
  await assert.rejects(
    readProjectSource(
      reader(quote, customer, {
        ...quote,
        data: { ...quote.data, customerId: 'other' },
      }),
      quote.id,
    ),
    /quotation changed/,
  );
});

test('customer selection rejects stale rows and expired lookups', async () => {
  const latest = { ...customer, module: 'customers' };
  const read = (record) =>
    selectedCustomer({ getDraft: async () => record }, customer, () => true);
  assert.deepEqual(await read(latest), customerLink(customer));
  for (const patch of [
    { id: 'other' },
    { module: 'projects' },
    { revision: 5 },
    { data: { ...customer.data, phone: 'changed' } },
    { confirmation: 'server' },
  ])
    await assert.rejects(read({ ...latest, ...patch }), /changed/);
  let active = true;
  const store = {
    async getDraft() {
      active = false;
      return null;
    },
    get: () => assert.fail('Retired lookup must stop'),
  };
  await assert.rejects(
    selectedCustomer(store, customer, () => active),
    /expired/,
  );
});
