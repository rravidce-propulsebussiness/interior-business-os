import assert from 'node:assert/strict';
import test from 'node:test';
import { openProjectPaymentDraft } from './project-payment-draft.ts';
import { WorkspaceDraftConflictError } from './workspace-projection.ts';

const target = {
  projectId: 'project-working-quotation',
  customerId: 'fixture-customer-a',
  name: 'Planning',
  index: 0,
  quotationRevision: 2,
};

function fixture() {
  const project = {
    id: target.projectId,
    module: 'projects',
    data: {
      quotationId: 'working-quotation',
      customer: 'Example site customer',
      customerId: target.customerId,
      quotationRevision: target.quotationRevision,
      estimateBeforeTax: '1000',
      paymentPlan: [{ name: 'Planning', percent: '100' }],
    },
  };
  let payment = null;
  return {
    mode: 'fixture',
    async getDraft(module, id) {
      if (module === project.module && id === project.id) return project;
      return payment;
    },
    async getDraftState() {
      return { draft: payment, revision: payment?.revision ?? null };
    },
    createDraftEditor(module, id, expected) {
      return {
        save: (data) => this.saveDraft(module, id, data, expected),
        discard: async () => {},
        close() {},
      };
    },
    async saveDraft(module, id, data, expected) {
      if (expected !== (payment?.revision ?? null))
        throw new WorkspaceDraftConflictError(expected, payment.revision);
      payment = { module, id, data, revision: (expected ?? 0) + 1 };
      return payment;
    },
  };
}

test('two requests reuse the same unposted payment draft and retain edits', async () => {
  const store = fixture();
  const open = () => openProjectPaymentDraft(store, () => true, target);
  const [first, second] = await Promise.all([open(), open()]);
  assert.equal(first, second);
  const payment = await store.getDraft('payments', first);
  assert.equal(payment.revision, 1);
  assert.equal(payment.data.partyName, 'Example site customer');
  assert.equal(payment.data.direction, 'Incoming');
  assert.equal(payment.data.amount, undefined);
  assert.equal(payment.data.date, undefined);
  const paid = { ...payment.data, payment_method: 'Cash', amount: '22.50' };
  await store.saveDraft('payments', first, paid, payment.revision);
  assert.equal(await open(), first);
  assert.deepEqual((await store.getDraft('payments', first)).data, paid);
});

test('wrong revision, customer, stage and expired scope are rejected', async () => {
  const store = fixture();
  for (const invalid of [
    { quotationRevision: 3 },
    { customerId: 'fixture-customer-b' },
    { name: 'Handover' },
  ])
    await assert.rejects(
      openProjectPaymentDraft(store, () => true, { ...target, ...invalid }),
    );
  let checks = 0;
  await assert.rejects(
    openProjectPaymentDraft(store, () => ++checks < 3, target),
  );
  assert.equal((await store.getDraftState()).draft, null);
});
