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
