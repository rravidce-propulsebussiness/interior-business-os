import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completionDraft,
  completionMatches,
  evidenceFields,
  matchesEvidence,
  readCompletion,
  verifyCompletionEvidence,
} from './milestone-evidence.ts';

const target = {
  projectId: 'project-a',
  milestoneId: 'step-a',
  projectName: 'East villa',
  milestoneName: 'Foundation',
};
const photoId = '00000000-0000-4000-8000-000000000001';
const row = {
  id: photoId,
  data: { attachment: { id: photoId }, ...evidenceFields(target) },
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

test('completion requires exact local evidence, workspace and a real past date', () => {
  const owner = {
    mode: 'fixture',
    scope: { userId: 'owner', organizationId: 'company' },
  };
  const saved = {
    ...row,
    revision: 3,
    data: {
      ...row.data,
      attachment: {
        ...owner,
        version: 1,
        id: row.id,
        name: 'foundation.jpg',
        mimeType: 'image/jpeg',
        byteLength: 12,
      },
    },
  };
  const result = completionDraft(
    target,
    saved,
    owner,
    '2028-02-29',
    '2028-03-01',
  );
  const valid = (file) =>
    completionMatches(target, result, file, owner, '2028-03-01');
  assert.ok(valid(saved));
  for (const attachment of [
    { ...saved.data.attachment, byteLength: 0 },
    { ...saved.data.attachment, mimeType: 'text/html' },
  ]) {
    const unavailable = { ...saved, data: { ...saved.data, attachment } };
    assert.equal(valid(unavailable), false);
    assert.throws(() =>
      completionDraft(target, unavailable, owner, '2028-02-29', '2028-03-01'),
    );
  }
  assert.equal(valid(null), false);
  assert.equal(valid({ ...saved, revision: 4 }), false);
  assert.equal(valid({ ...saved, id: 'replacement' }), false);
  assert.deepEqual(readCompletion(result), {
    date: '2028-02-29',
    evidenceId: row.id,
    evidenceRevision: 3,
  });
  for (const date of ['2028-03-02', '2027-02-29', '']) {
    assert.throws(() =>
      completionDraft(target, saved, owner, date, '2028-03-01'),
    );
  }
  for (const other of [
    { ...owner, mode: 'verified' },
    { ...owner, scope: { ...owner.scope, organizationId: 'other' } },
  ]) {
    assert.throws(() =>
      completionDraft(target, saved, other, '2028-02-29', '2028-03-01'),
    );
  }
  assert.throws(() =>
    completionDraft(
      { ...target, projectId: 'other' },
      saved,
      owner,
      '2028-02-29',
      '2028-03-01',
    ),
  );
  assert.equal(readCompletion({ ...result, evidenceRevision: 0 }), null);
  assert.equal(readCompletion({ ...result, date: 'invalid' }), null);
});

test('completion checks file readability only for its exact evidence revision', async () => {
  const owner = {
    mode: 'fixture',
    scope: { userId: 'owner', organizationId: 'company' },
  };
  const attachment = {
    ...owner,
    version: 1,
    id: row.id,
    name: 'foundation.jpg',
    mimeType: 'image/jpeg',
    byteLength: 12,
  };
  const saved = { ...row, revision: 3, data: { ...row.data, attachment } };
  const today = '2028-03-01';
  const recorded = completionDraft(target, saved, owner, today, today);
  const seen = [];
  const verify = async (file) => {
    seen.push(file.id);
  };
  await verifyCompletionEvidence(target, recorded, saved, owner, today, verify);
  await assert.rejects(
    verifyCompletionEvidence(
      target,
      recorded,
      { ...saved, revision: 4 },
      owner,
      today,
      verify,
    ),
    /no longer matches/,
  );
  assert.deepEqual(seen, [row.id]);
  await assert.rejects(
    verifyCompletionEvidence(
      target,
      recorded,
      saved,
      owner,
      today,
      async () => {
        throw new Error('Encrypted file unavailable');
      },
    ),
    /Encrypted file unavailable/,
  );
});
