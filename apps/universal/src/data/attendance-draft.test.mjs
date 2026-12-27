import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceKey, attendanceReview } from './attendance-draft.ts';

const employee = '00000000-0000-4000-8000-000000000112';
const date = '2028-02-29';

test('employee and calendar day both identify an attendance draft', () => {
  const id = attendanceKey(employee, date);
  assert.ok(id);
  assert.notEqual(id, attendanceKey(employee, '2028-03-01'));
  assert.notEqual(id, attendanceKey(employee.replace('112', '113'), date));
  assert.equal(attendanceKey(employee, '2027-02-29'), null);
  assert.equal(attendanceKey('unlinked', date), null);
});

test('attendance review allows only known statuses and bounded notes', () => {
  const review = (status, notes) =>
    attendanceReview(employee, date, { status, notes, private: true });
  for (const status of ['present', 'absent', 'half_day', 'leave'])
    assert.deepEqual(review(status, ' Site '), {
      employeeId: employee,
      date,
      status,
      notes: 'Site',
    });
  assert.equal(review('unknown', ''), null);
  assert.equal(review('present', 'x'.repeat(301)), null);
});
