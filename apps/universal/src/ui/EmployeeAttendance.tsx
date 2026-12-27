import { useState } from 'react';
import {
  attendanceKey,
  attendanceReview,
  attendanceStatuses,
} from '../data/attendance-draft';
import { localDay } from '../data/project-timeline';
import { useDraft } from '../data/use-draft';
import { Button, Card, Field, Notice } from './components';
import { DraftRecovery } from './DraftRecovery';
import { NativeFields } from './NativeFields';

function DayEntry({
  employee,
  date,
  id,
}: {
  employee: string;
  date: string;
  id: string;
}) {
  const draft = useDraft('attendance', id, { status: '', notes: '' });
  const { data, ready, update, status } = draft;
  const review = attendanceReview(employee, date, data);
  return (
    <>
      <DraftRecovery draft={draft} />
      {ready && (
        <>
          <NativeFields
            fields={[
              {
                key: 'status',
                label: 'Attendance',
                required: true,
                options: attendanceStatuses,
              },
              { key: 'notes', label: 'Attendance notes', type: 'textarea' },
            ]}
            values={data}
            onChange={update}
          />
          {typeof data.notes === 'string' && data.notes.trim().length > 300 && (
            <Notice error>Keep attendance notes within 300 characters.</Notice>
          )}
          {review && status === 'saved' && (
            <Notice>Attendance draft saved locally · Not submitted</Notice>
          )}
          {status === 'saving' && <Notice>Saving attendance…</Notice>}
        </>
      )}
    </>
  );
}

export function EmployeeAttendance({ employee }: { employee: string }) {
  const [date, setDate] = useState(localDay);
  const id = attendanceKey(employee, date);
  return (
    <Card title="Daily attendance draft">
      <Field
        label="Attendance date"
        placeholder="YYYY-MM-DD"
        value={date}
        onChange={setDate}
        error={id ? undefined : 'Enter a valid date.'}
      />
      <Button title="Today" secondary onPress={() => setDate(localDay())} />
      {id && <DayEntry key={id} employee={employee} date={date} id={id} />}
    </Card>
  );
}
