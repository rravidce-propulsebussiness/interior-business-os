import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareCustomerDraft } from './lead-customer-draft.ts';
import { WorkspaceDraftConflictError } from './workspace-projection.ts';

const leadId = 'local-lead-1';
const lead = {
  data: {
    name: 'Ananya Synthetic Enquiry',
    phone: '+1 202 555 0107',
    notes: 'Private lead review',
  },
};
const current = () => {};

function fixture({ source = lead, record = null, mode = 'fixture' } = {}) {
  let draft = null;
  let revision = 3; // A prior local deletion retains its revision.
  let discarded = 0;
  const store = {
    mode,
    can: () => true,
    async get(module) {
      return module === 'customers' ? record : null;
    },
    async getDraftState() {
      return { draft, revision };
    },
    async getDraft(module, id) {
      assert.equal(id, leadId);
      return module === 'leads' ? source : draft;
    },
    createDraftEditor(module, id, expected) {
      assert.equal(module, 'customers');
      assert.equal(id, leadId);
      return {
        async save(data) {
          if (revision !== expected)
            throw new WorkspaceDraftConflictError(expected, revision);
          draft = { data, revision: ++revision };
        },
        async discard() {
          discarded++;
        },
        close() {},
      };
    },
  };
  return { store, discarded: () => discarded };
}

test('concurrent callers share one draft and keep edits', async () => {
  const { store, discarded } = fixture();
  const prepare = () => prepareCustomerDraft(store, leadId, current);
  assert.deepEqual(await Promise.all([prepare(), prepare()]), [leadId, leadId]);
  assert.equal(discarded(), 1);
  const saved = await store.getDraft('customers', leadId);
  assert.deepEqual(saved, {
    revision: 4,
    data: {
      display_name: lead.data.name,
      phone: lead.data.phone,
      source_lead_id: leadId,
    },
  });
  await store.createDraftEditor('customers', leadId, 4).save({
    ...saved.data,
    display_name: 'Edited customer name',
  });
  assert.equal(await prepare(), leadId);
  const edited = await store.getDraft('customers', leadId);
  assert.equal(edited.revision, 5);
  assert.equal(edited.data.display_name, 'Edited customer name');
});

test('rejects unavailable, retired and conflicting sources', async () => {
  const cases = [
    [fixture({ mode: 'verified' }), current, /unavailable/],
    [fixture({ source: null }), current, /Save a lead name/],
    [fixture({ record: { id: leadId } }), current, /already uses/],
    [
      fixture(),
      (() => {
        let remaining = 2;
        return () => {
          if (remaining-- === 0) throw new Error('scope changed');
        };
      })(),
      /scope changed/,
    ],
  ];
  for (const [{ store }, assertCurrent, error] of cases) {
    await assert.rejects(
      prepareCustomerDraft(store, leadId, assertCurrent),
      error,
    );
    assert.equal((await store.getDraftState('customers', leadId)).draft, null);
  }
});
