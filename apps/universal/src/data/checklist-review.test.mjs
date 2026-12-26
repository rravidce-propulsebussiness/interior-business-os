import assert from 'node:assert/strict';
import test from 'node:test';
import { checklistIssues, frozenChecklist } from './checklist-review.ts';

const door = { key: 'door', required: true };
const source = { checklist: [door, { key: 'paint', required: false }] };
const answers = (result, optional = 'na') => ({
  results: [
    { key: 'paint', result: optional },
    { key: 'door', result },
  ],
  status: 'passed',
  commercial_review: 'Reviewed',
  materials_review: 'Reviewed',
});

test('incomplete drafts stay editable but approvals check required rows', () => {
  const draft = answers('not_checked');
  assert.deepEqual(checklistIssues('inspection_save', source, draft), {});
  for (const action of ['inspection_approve', 'handover_approve']) {
    for (const result of ['not_checked', 'na', 'fail'])
      assert.ok(
        checklistIssues(action, source, answers(result))['results.1.result'],
      );
    assert.deepEqual(checklistIssues(action, source, answers('pass')), {});
    const failed = answers('pass', 'fail');
    assert.ok(checklistIssues(action, source, failed)['results.0.result']);
  }
  const rejected = { ...answers('fail'), status: 'failed' };
  assert.deepEqual(checklistIssues('inspection_approve', source, rejected), {});
});

test('original keys are unique and handover reviews cannot be blank', () => {
  assert.throws(() => frozenChecklist({ checklist: [door, door] }));
  const draft = answers('pass');
  draft.results[1].key = 'paint';
  draft.materials_review = '  ';
  const issues = checklistIssues('handover_approve', source, draft);
  assert.ok(issues['results.1.key']);
  assert.ok(issues.results);
  assert.ok(issues.materials_review);
});

test('blank warranty fields retain dates from the same handover', () => {
  const values = { warranty_start: '2028-02-29', warranty_end: '2029-02-28' };
  for (const action of ['handover_save', 'handover_approve']) {
    const original = { ...source, values };
    const review = (warranty_start, warranty_end) =>
      checklistIssues(action, original, {
        ...answers('pass'),
        warranty_start,
        warranty_end,
      });
    assert.ok(review('', '2028-02-28').warranty_end);
    assert.ok(review('2029-03-01', '').warranty_start);
    assert.ok(review('2029-02-29', '').warranty_start);
    assert.deepEqual(review('', '2028-02-29'), {});
    assert.deepEqual(review('2029-03-01', '2030-03-01'), {});
    assert.deepEqual(review('', ''), {});
  }
});

test('flat handover records also retain saved dates', () => {
  const original = { ...source, warranty_end: '2029-02-28' };
  const draft = { ...answers('pass'), warranty_start: '2030-01-01' };
  assert.ok(checklistIssues('handover_save', original, draft).warranty_start);
  assert.deepEqual(checklistIssues('inspection_save', original, draft), {});
});
