import assert from 'node:assert/strict';
import test from 'node:test';
import { collectIssues, rowIssues } from './operation-issues.ts';

test('material quantities stay on the correct item including row 10', () => {
  const issues = collectIssues([
    { path: 'input.items.1.quantity', message: 'Required.' },
    { path: 'items.10.quantity', message: 'Too many decimals.' },
    { path: 'items.1.quantity', message: 'Required.' },
    { path: 'items.1.quantity', message: 'Use a number.' },
    { path: 'items', message: 'Check the list.' },
  ]);
  assert.deepEqual(rowIssues(issues, 'items', 1), {
    quantity: 'Required. Use a number.',
  });
  assert.deepEqual(rowIssues(issues, 'items', 10), {
    quantity: 'Too many decimals.',
  });
  assert.equal(issues.items, 'Check the list.');
});

test('nested checklist validation does not leak into another inspection', () => {
  const issues = collectIssues([
    { path: 'checks.0.results.3.note', message: 'Add a note.' },
    { path: '', message: 'Check this form.' },
  ]);
  assert.deepEqual(rowIssues(issues, 'checks', 1), {});
  const first = rowIssues(issues, 'checks', 0);
  assert.deepEqual(rowIssues(first, 'results', 3), { note: 'Add a note.' });
  assert.equal(issues[''], 'Check this form.');
});
