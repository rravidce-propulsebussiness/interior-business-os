import assert from 'node:assert/strict';
import test from 'node:test';
import { evidenceFields, matchesEvidence } from './milestone-evidence.ts';

const target = {
  projectId: 'project-a',
  milestoneId: 'step-a',
  projectName: 'East villa',
  milestoneName: 'Foundation',
};
const row = {
  id: 'photo',
  data: { attachment: { id: 'photo' }, ...evidenceFields(target) },
};

test('evidence follows stable identities across renaming and reordering', () => {
  assert.ok(matchesEvidence(row, { ...target, milestoneName: 'Excavation' }));
  for (const patch of [{ projectId: 'other' }, { milestoneId: 'other' }])
    assert.equal(matchesEvidence(row, { ...target, ...patch }), false);
});

test('ordinary files and mismatched IDs are excluded', () => {
  assert.deepEqual(evidenceFields(), {});
  assert.throws(() => evidenceFields({ ...target, milestoneId: '' }));
  assert.equal(matchesEvidence({ ...row, id: 'other' }, target), false);
  assert.equal(matchesEvidence({ id: 'photo', data: {} }, target), false);
});
