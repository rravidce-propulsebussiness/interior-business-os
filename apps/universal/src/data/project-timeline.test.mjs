import assert from 'node:assert/strict';
import test from 'node:test';
import {
  milestoneIssues,
  milestoneRows,
  moveMilestone,
  timelineSummary,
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

test('malformed saved timelines are distinct from new projects', () => {
  assert.deepEqual(milestoneRows(undefined), []);
  assert.deepEqual(milestoneRows([first]), [first]);
  for (const value of [null, {}, [{}], [first, first]])
    assert.equal(milestoneRows(value), null);
});
