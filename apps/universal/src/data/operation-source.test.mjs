import assert from 'node:assert/strict';
import test from 'node:test';
import { operationSource, verifyOperationSource } from './operation-source.ts';

const entity = 'project_tasks';
const id = 'task-a';
const row = {
  id,
  module: entity,
  confirmation: 'server',
  revision: 52,
  data: { version: 3, notes: 'unrelated' },
};

test('source identity uses business version and never copies notes', async () => {
  const store = { get: async () => row };
  const selection = await operationSource(store, entity, id);
  assert.deepEqual(selection, { id, version: '3' });
  assert.ok(await verifyOperationSource(store, entity, selection));
  store.get = async () => ({ ...row, data: { version: 4 } });
  assert.equal(await verifyOperationSource(store, entity, selection), false);
});

test('missing, mismatched and local-only sources fail closed', async () => {
  for (const value of [
    null,
    { ...row, module: 'other' },
    { ...row, id: 'other' },
    { ...row, confirmation: 'local-draft' },
    { ...row, data: { id: 'other', version: 3 } },
    ...[undefined, 0, 1.5, '3e4', true, Number.MAX_SAFE_INTEGER].map(
      (version) => ({ ...row, data: { version } }),
    ),
  ])
    await assert.rejects(
      operationSource({ get: async () => value }, entity, id),
    );
});
