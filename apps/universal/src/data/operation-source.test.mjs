import assert from 'node:assert/strict';
import test from 'node:test';
import {
  missingReferences,
  operationSource,
  requestNeedsSeparateDraft,
  snagNeedsSeparateDraft,
  sourceNeedsSeparateDraft,
  taskDependencyIssues,
  workNeedsSeparateDraft,
  verifyOperationSource,
} from './operation-source.ts';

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

test('repeated missing references report each row with one lookup', async () => {
  const fields = [
    { key: 'items', children: [{ key: 'task', reference: entity }] },
  ];
  let reads = 0;
  const store = {
    async get(module, key) {
      reads++;
      if (key === id) return row;
      throw Error('unavailable');
    },
  };
  const data = {
    items: [{ task: id }, { task: 'gone' }, { task: 'gone' }, { task: '' }],
  };
  const issues = await missingReferences(store, fields, data, () => true);
  assert.deepEqual(Object.keys(issues), ['items.1.task', 'items.2.task']);
  assert.equal(reads, 2);
});

test('reference checks stop when the workspace changes', async () => {
  let reads = 0;
  const store = {
    async get() {
      reads++;
      return row;
    },
  };
  const fields = ['a', 'b'].map((key) => ({ key, reference: entity }));
  const data = { a: id, b: 'next' };
  await missingReferences(store, fields, data, () => !reads);
  assert.equal(reads, 1);
});

test('links reject conflicting IDs and draft records', async () => {
  const fields = [{ key: 'task', reference: entity }];
  for (const record of [
    { ...row, data: { id: 'different' } },
    { ...row, data: { id: null } },
    { ...row, confirmation: 'local-draft' },
    { ...row, module: 'other' },
  ]) {
    const issues = await missingReferences(
      { get: async () => record },
      fields,
      { task: id },
      () => true,
    );
    assert.deepEqual(Object.keys(issues), ['task']);
  }
});

test('lookup cache distinguishes pairs containing colons', async () => {
  const fields = [
    { key: 'a', reference: 'tasks' },
    { key: 'b', reference: 'tasks:site' },
  ];
  const issues = await missingReferences(
    { get: async () => ({ ...row, module: 'tasks', id: 'site:1' }) },
    fields,
    { a: 'site:1', b: '1' },
    () => true,
  );
  assert.deepEqual(Object.keys(issues), ['b']);
});

test('snag edits stay with the selected defect and revision', () => {
  const link = { id: 'door', version: '3' };
  const other = { ...link, id: 'window' };
  assert.equal(snagNeedsSeparateDraft(link, other), false);
  const keys = ['assigned_to', 'vendor_id', 'resolution', 'verification'];
  for (const key of keys) {
    const draft = { ...link, [key]: 'saved' };
    assert.equal(snagNeedsSeparateDraft(draft, link), false);
    assert.equal(snagNeedsSeparateDraft(draft, other), true);
    const revised = { ...link, version: '4' };
    assert.equal(snagNeedsSeparateDraft(draft, revised), true);
  }
});

test('work edits cannot follow a new order or measurement version', () => {
  const link = { id: 'floor', version: '2' };
  const other = { ...link, id: 'paint' };
  const revised = { ...link, version: '3' };
  assert.equal(workNeedsSeparateDraft(link, other), false);
  for (const patch of [
    { reason: 'Check quantity' },
    { note: 'First floor' },
    { quantity: '0.000001' },
    { completed_percentage: '0' },
    { accepted_percentage: '0' },
    { area_id: 'entry' },
    { measurement_date: '2028-02-29' },
  ]) {
    const data = { ...link, ...patch };
    assert.equal(workNeedsSeparateDraft(data, link), false);
    assert.equal(workNeedsSeparateDraft(data, other), true);
    assert.equal(workNeedsSeparateDraft(data, revised), true);
  }
});

test('material decisions stay with their request and revision', () => {
  const link = { id: 'request-a', version: '2' };
  const other = { ...link, id: 'request-b' };
  const revised = { ...link, version: '3' };
  assert.equal(requestNeedsSeparateDraft({ ...link, items: [] }, other), false);
  for (const fields of [
    { items: [{ id: 'item-a', approved_quantity: '0' }] },
    { reason: 'Site work deferred' },
  ]) {
    const draft = { ...link, ...fields };
    assert.equal(requestNeedsSeparateDraft(draft, link), false);
    assert.equal(requestNeedsSeparateDraft(draft, revised), true);
    assert.equal(requestNeedsSeparateDraft(draft, other), true);
  }
});

test('all versioned operation families preserve entered raw fields', () => {
  const link = { id: 'source-a', version: '2' };
  const other = { ...link, id: 'source-b' };
  const revised = { ...link, version: '3' };
  const inputs = [
    { note: 'Check the entrance' },
    { notes: 'Prepare next revision' },
    { status: 'on_hold' },
    { completion_percentage: '0' },
    { predecessor_id: 'task-b' },
    { customer_notes: 'Retained handover note' },
    { warranty_end: '2028-02-29' },
    { results: [{ key: 'wall', result: 'not_checked', note: '' }] },
    { resolution: ' ' },
    { unexpected: 0 },
  ];
  for (const input of inputs) {
    const data = { ...link, ...input };
    assert.equal(sourceNeedsSeparateDraft(data, link), false);
    assert.equal(sourceNeedsSeparateDraft(data, revised), true);
    assert.equal(sourceNeedsSeparateDraft(data, other), true);
    assert.equal(sourceNeedsSeparateDraft(input, other), false);
  }
});

test('an untouched source selection can be corrected without another draft', () => {
  const data = {
    id: 'source-a',
    version: '2',
    note: '',
    results: [],
    optional: null,
    active: false,
  };
  assert.equal(
    sourceNeedsSeparateDraft(data, { id: 'source-b', version: '3' }),
    false,
  );
});

test('predecessors must be other tasks in the same project', async () => {
  const task = {
    link: { id: 'task-one', version: '1' },
    data: { project_id: 'villa' },
    status: 'todo',
  };
  const row = {
    module: 'project_tasks',
    id: 'wiring',
    confirmation: 'server',
    data: { project_id: 'villa' },
  };
  let reads = 0;
  let current = true;
  const store = {
    async get(module, id) {
      assert.equal(module, 'project_tasks');
      assert.equal(id, 'wiring');
      reads++;
      return row;
    },
  };
  const review = (id) => taskDependencyIssues(store, task, id, () => current);
  assert.match((await review('TASK-ONE')).predecessor_id, /own predecessor/);
  assert.equal(reads, 0);
  assert.deepEqual(await review('wiring'), {});
  row.data.project_id = 'neighbor';
  assert.match((await review('wiring')).predecessor_id, /same project/);
  row.confirmation = 'local';
  const unavailable = /available predecessor/;
  assert.match((await review('wiring')).predecessor_id, unavailable);
  current = false;
  assert.match((await review('wiring')).predecessor_id, unavailable);
  assert.equal(reads, 3);
});
