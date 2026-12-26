import assert from 'node:assert/strict';
import test from 'node:test';
import { operationChoices, operationDraftId } from './operation-drafts.ts';

const action = 'save_inventory_locations';
const suffix = '00000000-0000-4000-8000-000000000001';

test('separate work items preserve the original action draft', () => {
  const id = operationDraftId(action, suffix);
  assert.notEqual(id, action);
  assert.notEqual(id, operationDraftId('inspection_create', suffix));
  assert.throws(() => operationDraftId(action, 'bad'));
  assert.throws(() => operationDraftId('invalid:key', suffix));
  const data = { name: 'Store' };
  assert.deepEqual(
    operationChoices(action, [
      { id, data },
      { id: action, data },
      { id: 'inspection_create:' + suffix, data },
      { id: action + ':broken', data },
    ]),
    [{ id, title: 'Store · 00000001' }],
  );
});

test('choice labels never serialize nested rows or unrelated fields', () => {
  const id = operationDraftId(action, suffix);
  const data = { name: ['private'], unrelated: 'private' };
  assert.equal(
    operationChoices(action, [{ id, data }])[0].title,
    'Draft · 00000001',
  );
});

test('site notes and movements have recognizable draft labels', () => {
  for (const [action, data] of [
    ['site_note', { note: 'Inspect plaster' }],
    ['stock_transfer', { reason: 'Deliver tiles' }],
  ]) {
    const id = operationDraftId(action, suffix);
    const [choice] = operationChoices(action, [{ id, data }]);
    assert.equal(choice.title, Object.values(data)[0] + ' · 00000001');
  }
});
