import assert from 'node:assert/strict';
import test from 'node:test';
import {
  financeAttachment,
  financeAttachmentFields,
  financeAttachmentTarget,
} from './finance-attachment.ts';

const target = financeAttachmentTarget('expenses', 'financial-fixture');
const owner = {
  scope: { userId: 'user', organizationId: 'organization' },
  mode: 'fixture',
};
const file = {
  ...owner,
  id: '00000000-0000-4000-8000-000000000001',
  version: 1,
  name: 'synthetic-note.txt',
  mimeType: 'text/plain',
  byteLength: 28,
};

test('supporting files require the exact saved local finance draft', async () => {
  const draft = { id: target.financeDraftId, module: target.financeModule };
  const store = {
    ...owner,
    async getDraft(module, id) {
      assert.equal(module, draft.module);
      assert.equal(id, draft.id);
      return draft;
    },
  };
  assert.deepEqual(await financeAttachmentFields(store, target), target);
  assert.equal(financeAttachmentTarget('leads', draft.id), null);
  assert.equal(financeAttachmentTarget('expenses', 'financial-../a'), null);
  await assert.rejects(
    financeAttachmentFields({ ...store, mode: 'verified' }, target),
    /Select a local finance draft/,
  );
  for (const row of [null, { ...draft, module: 'payments' }])
    await assert.rejects(
      financeAttachmentFields({ ...store, getDraft: async () => row }, target),
      /Save the finance draft/,
    );
});

test('a supporting file cannot follow a different draft or workspace', () => {
  const row = { id: file.id, data: { ...target, attachment: file } };
  assert.equal(financeAttachment(row, target, owner), file);
  assert.equal(
    financeAttachment(row, { ...target, financeModule: 'payments' }, owner),
    null,
  );
  assert.equal(
    financeAttachment(
      row,
      { ...target, financeDraftId: 'financial-another' },
      owner,
    ),
    null,
  );
  assert.equal(
    financeAttachment(row, target, {
      ...owner,
      scope: { ...owner.scope, organizationId: 'elsewhere' },
    }),
    null,
  );
});
