import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dailyPlan,
  localDay,
  milestoneIssues,
  milestoneRows,
  moveMilestone,
  timelineSummary,
  unplannedPaymentStages,
} from './project-timeline.ts';

const first = {
  id: 'a',
  name: 'Foundation',
  planned_start: '2028-02-29',
  planned_end: '2028-03-08',
};
const second = {
  id: 'b',
  name: 'Site setup',
  planned_start: '2028-02-20',
  planned_end: '2028-02-20',
};

test('manual and renamed imported milestones keep their original payment stage', () => {
  const stages = ['Site Setup', 'Handover', 'Excavation'].map((name) => ({
    name,
  }));
  const rows = [
    { ...second, name: ' Site  setup ' },
    { ...first, name: 'Final inspection', paymentStage: 'Handover' },
  ];
  assert.deepEqual(unplannedPaymentStages(rows, stages), ['Excavation']);
  assert.deepEqual(unplannedPaymentStages([], stages), [
    'Site Setup',
    'Handover',
    'Excavation',
  ]);
});

test('valid leap days and same-day work survive schedule ordering', () => {
  const rows = [first, second];
  const moved = moveMilestone(rows, 1, -1);
  assert.equal(moved[0], second);
  assert.equal(rows[0], first);
  assert.equal(moveMilestone(rows, 0, -1), rows);
  const summary = timelineSummary(moved);
  assert.equal(summary.start, '2028-02-20');
  assert.equal(summary.end, '2028-03-08');
  assert.deepEqual(summary.lines[1].slice(0, 2), [2, 'Foundation']);
});

test('partial or reversed dates never become printable plans', () => {
  for (const planned_start of ['', '2027-02-29', '2028-02-30', '2028-03-09'])
    assert.equal(timelineSummary([{ ...first, planned_start }]), null);
  assert.ok(milestoneIssues({ ...first, name: ' ' }).name);
  assert.equal(timelineSummary([]), null);
});

test('stored non-text dates stay out of project plans and daily work', () => {
  for (const key of ['planned_start', 'planned_end']) {
    const malformed = { ...first, [key]: [first[key]] };
    assert.equal(milestoneIssues(malformed)[key], 'Use a valid YYYY-MM-DD.');
    assert.equal(timelineSummary([malformed]), null);
    assert.deepEqual(dailyPlan([malformed], first.planned_start), {
      work: [],
      earlierWork: [],
      incomplete: 1,
    });
  }
});

test('malformed saved timelines are distinct from new projects', () => {
  assert.deepEqual(milestoneRows(undefined), []);
  assert.deepEqual(milestoneRows([first]), [first]);
  for (const value of [null, {}, [{}], [first, first]])
    assert.equal(milestoneRows(value), null);
});

test('daily plan includes both boundaries and reports incomplete rows', () => {
  const overlap = { ...second, planned_end: first.planned_start };
  const rows = [overlap, first, { id: 'unfinished' }];
  assert.deepEqual(dailyPlan(rows, first.planned_start), {
    work: [overlap, first],
    earlierWork: [],
    incomplete: 1,
  });
  assert.deepEqual(dailyPlan(rows, first.planned_end).work, [first]);
  assert.deepEqual(dailyPlan(rows, '2028-03-09').work, []);
  assert.equal(dailyPlan(rows, '2028-02-30'), null);
});

test('earlier work remains visible until its completion date', () => {
  const completion = {
    date: '2028-03-01',
    evidenceId: 'fixture-photo',
    evidenceRevision: 1,
  };
  const prior = { ...second, completion };
  const open = { ...second, id: 'c', name: 'Excavation' };
  const rows = [first, prior, open];
  assert.deepEqual(dailyPlan(rows, '2028-02-20').earlierWork, []);
  assert.deepEqual(dailyPlan(rows, '2028-02-29').earlierWork, [prior, open]);
  assert.deepEqual(dailyPlan(rows, '2028-03-01').earlierWork, [open]);
});

test('today follows the local calendar through midnight', () => {
  assert.equal(localDay(new Date(2028, 0, 1, 0, 1)), '2028-01-01');
  assert.equal(localDay(new Date(2027, 11, 31, 23, 59)), '2027-12-31');
});
