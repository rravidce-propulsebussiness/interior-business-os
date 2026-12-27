import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diaryAttachment,
  diaryAttachmentFields,
  diaryDays,
  diaryKey,
  diaryReview,
} from './site-diary.ts';

const project = 'project-working-quotation';
const second = 'project-estimate-00000000-0000-4000-8000-000000000001';
const day = '2028-02-29';

test('report evidence stays bound to the exact project, day and workspace', () => {
  const diaryId = diaryKey(project, day);
  const owner = {
    mode: 'fixture',
    scope: { userId: 'synthetic-user', organizationId: 'synthetic-company' },
  };
  const attachment = {
    ...owner,
    id: '00000000-0000-4000-8000-000000000001',
    version: 1,
    name: 'daily-note.txt',
    mimeType: 'text/plain',
    byteLength: 24,
  };
  const fields = diaryAttachmentFields({ diaryId, projectName: 'East villa' });
  assert.equal(fields.diaryDate, day);
  assert.ok(!Object.hasOwn(fields, 'evidenceMilestoneId'));
  const row = { id: attachment.id, data: { attachment, ...fields } };
  assert.equal(diaryAttachment(row, diaryId, owner), attachment);
  assert.equal(diaryAttachment(row, diaryKey(second, day), owner), null);
  assert.equal(
    diaryAttachment(row, diaryKey(project, '2028-03-01'), owner),
    null,
  );
  assert.equal(
    diaryAttachment(row, diaryId, { ...owner, mode: 'verified' }),
    null,
  );
  assert.throws(() =>
    diaryAttachmentFields({
      diaryId: project + ':2027-02-29',
      projectName: '',
    }),
  );
});

test('history keeps exact project and date identities across renames', () => {
  assert.equal(diaryKey(project, '2027-02-29'), null);
  assert.equal(diaryKey('unknown', day), null);
  const rows = [
    { id: diaryKey(project, day) },
    { id: diaryKey(second, day) },
    { id: project + ':2028-02-31' },
    { id: diaryKey(project, '2028-03-01') },
  ];
  assert.deepEqual(diaryDays(project, rows), ['2028-03-01', day]);
  assert.deepEqual(diaryDays(second, rows), [day]);
});

test('diary PDF includes only recorded fields, including zero crew', () => {
  const data = { curing: 'Slab at 8 am', crew: '0', unrelated: 'secret' };
  const { document } = diaryReview(data, day, 'Villa');
  assert.deepEqual(document.sections[0].rows, [
    ['People on site', '0'],
    ['Curing areas and times', 'Slab at 8 am'],
  ]);
  for (const invalid of [{}, { work: ' ' }, { crew: '-1' }, { crew: '2.5' }])
    assert.equal(diaryReview(invalid, day, 'Villa').document, null);
});

test('current schedule remains separate from recorded daily work', () => {
  const day = '2028-02-29';
  const task = { id: 'a', name: 'Site', planned_start: day, planned_end: day };
  const schedule = [task, { id: 'b' }];
  const review = (data) => diaryReview(data, day, 'Villa', schedule);
  assert.equal(review({}).document, null);
  const { document, plan } = review({ work: 'Survey completed' });
  assert.equal(plan.incomplete, 1);
  assert.deepEqual(document.sections[0].rows, [['Site', day, day, 'Planned']]);
  assert.equal(document.sections[1].rows[0][1], 'Survey completed');
  assert.match(document.footer, /Incomplete schedule/);
});

test('diary includes completion drafts only from their actual date', () => {
  const task = {
    id: 'foundation',
    name: 'Foundation',
    planned_start: '2028-02-28',
    planned_end: '2028-03-02',
    completion: {
      date: '2028-03-01',
      evidenceId: 'fixture-photo',
      evidenceRevision: 1,
    },
  };
  const dates = ['2028-02-29', '2028-03-01', '2028-03-02'];
  const statuses = dates.map((date) => {
    const { document } = diaryReview({ work: 'Survey' }, date, 'Villa', [task]);
    return document.sections[0].rows[0][3];
  });
  assert.deepEqual(statuses, [
    'Planned',
    'Completion draft · 2028-03-01',
    'Completion draft · 2028-03-01',
  ]);
});

test('diary PDF retains earlier work separately from the recorded day', () => {
  const task = {
    id: 'prior',
    name: 'Site setup',
    planned_start: '2028-02-27',
    planned_end: '2028-02-28',
  };
  const { document } = diaryReview({ work: 'Survey' }, day, 'Villa', [task]);
  assert.equal(
    document.sections[0].heading,
    'Earlier milestones without completion drafts',
  );
  assert.deepEqual(document.sections[0].rows, [['Site setup', '2028-02-28']]);
  assert.equal(document.sections[1].heading, 'Site diary');
});

test('the daily report keeps recorded work when a stored date is malformed', () => {
  const schedule = [
    { id: 'a', name: 'Survey', planned_start: [day], planned_end: day },
  ];
  const { document, plan } = diaryReview(
    { work: 'Site inspected' },
    day,
    'Villa',
    schedule,
  );
  assert.deepEqual(plan, { work: [], earlierWork: [], incomplete: 1 });
  assert.deepEqual(
    document.sections.map((section) => section.heading),
    ['Site diary'],
  );
  assert.deepEqual(document.sections[0].rows, [
    ['Work carried out', 'Site inspected'],
  ]);
  assert.match(document.footer, /Incomplete schedule/);
});
