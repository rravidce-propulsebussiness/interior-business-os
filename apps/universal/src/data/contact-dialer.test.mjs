import assert from 'node:assert/strict';
import test from 'node:test';
import {
  confirmedContactPhone,
  openConfirmedContactDialer,
} from './contact-dialer.ts';

const scope = { userId: 'verified-user', organizationId: 'verified-company' };
const phone = '+919000001234';
const record = (module = 'leads', patch = {}) => ({
  scope,
  confirmation: 'server',
  module,
  id: 'contact-1',
  data: { phone: '+91 (90000) 01234' },
  ...patch,
});

function harness(row = record()) {
  const calls = [];
  return {
    calls,
    store: { scope, get: async () => row },
    devices: { openPhoneDialer: async (number) => calls.push(number) },
  };
}

test('confirmed lead and customer numbers use the ordinary phone dialer', async () => {
  for (const moduleId of ['leads', 'customers']) {
    const { store, devices, calls } = harness(record(moduleId));
    assert.equal(
      confirmedContactPhone(record(moduleId), moduleId, 'contact-1'),
      phone,
    );
    await openConfirmedContactDialer(
      store,
      devices,
      () => {},
      moduleId,
      'contact-1',
      phone,
    );
    assert.deepEqual(calls, [phone]);
  }
});

test('drafts, unrelated modules, other identities and unsafe numbers cannot dial', () => {
  for (const row of [
    null,
    record('leads', { confirmation: 'local-draft' }),
    record('projects'),
    record('leads', { id: 'other' }),
    record('leads', { data: { phone: 'tel:9000001234' } }),
    record('leads', { data: { phone: '*123#' } }),
    record('leads', { data: { phone: 9000001234 } }),
  ])
    assert.equal(confirmedContactPhone(row, 'leads', 'contact-1'), null);
  assert.equal(
    confirmedContactPhone(record('projects'), 'projects', 'contact-1'),
    null,
  );
});

test('removed, changed or unauthorized records fail without opening the dialer', async () => {
  for (const row of [
    null,
    record('leads', { data: { phone: '9000005678' } }),
    record('leads', { confirmation: 'local-draft' }),
    record('leads', { scope: { ...scope, userId: 'other-user' } }),
    record('leads', { scope: { ...scope, organizationId: 'other-company' } }),
  ]) {
    const { store, devices, calls } = harness(row);
    await assert.rejects(
      openConfirmedContactDialer(
        store,
        devices,
        () => {},
        'leads',
        'contact-1',
        phone,
      ),
    );
    assert.deepEqual(calls, []);
  }
});

test('a retired scope cannot open a dialer even if its record read finishes', async () => {
  const { store, devices, calls } = harness();
  let current = true;
  store.get = async () => {
    current = false;
    return record();
  };
  await assert.rejects(
    openConfirmedContactDialer(
      store,
      devices,
      () => {
        if (!current) throw Error('Scope retired');
      },
      'leads',
      'contact-1',
      phone,
    ),
  );
  assert.deepEqual(calls, []);
});

test('an already retired scope performs no read or device action', async () => {
  const { devices, calls } = harness();
  let reads = 0;
  await assert.rejects(
    openConfirmedContactDialer(
      { scope, get: async () => (reads++, record()) },
      devices,
      () => {
        throw Error('Scope retired');
      },
      'leads',
      'contact-1',
      phone,
    ),
  );
  assert.equal(reads, 0);
  assert.deepEqual(calls, []);
});
