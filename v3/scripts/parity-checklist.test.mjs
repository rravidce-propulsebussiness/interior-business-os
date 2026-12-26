import assert from 'node:assert/strict';
import test from 'node:test';
import { checklist, currentInventory } from './parity-checklist.mjs';

test('every catalog entry has a distinct pending acceptance review', () => {
  const inventory = currentInventory();
  const rows = checklist(inventory);
  const totals = inventory.totals;
  const expected = {
    feed: totals.moduleFeeds,
    screen: totals.screens,
    handler: totals.routeHandlers,
    action: totals.exportedServerActions,
    editor: totals.editorKinds,
    simple: totals.simpleEditors,
  };
  for (const [kind, count] of Object.entries(expected))
    assert.equal(
      rows.filter((row) => row.id.startsWith(kind + ':')).length,
      count,
    );
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  for (const row of rows) {
    assert.equal(row.acceptance, 'pending');
    assert.ok(row.blocker);
    if (row.test !== 'unverified') assert.ok(row.evidence && row.scope);
  }
  for (const editor of inventory.simpleEditors)
    assert.equal(
      rows.find((row) => row.id === 'simple:' + editor.entity).permission,
      editor.permission,
    );
});

test('rejects duplicate actions and obsolete evidence mappings', () => {
  const inventory = currentInventory();
  inventory.actions.push(inventory.actions[0]);
  assert.throws(() => checklist(inventory), /Invalid entry/);
  inventory.actions.pop();
  delete inventory.moduleRoutes.projects;
  assert.throws(() => checklist(inventory), /Stale observation/);
});

test('local evidence references resolve to executable test files', async () => {
  const { stat } = await import('node:fs/promises');
  const rows = checklist(currentInventory());
  for (const row of rows.filter((entry) => entry.test === 'local')) {
    assert.match(row.evidence, /^apps\/universal\/src\/[\w/-]+\.test\.mjs$/);
    const file = new URL('../../' + row.evidence, import.meta.url);
    const info = await stat(file);
    assert.ok(info.isFile() && info.size > 0, row.id);
  }
});
