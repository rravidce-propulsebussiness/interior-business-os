import { phoneDraftWriter, phoneRows, type PhoneRow } from '../phone-editor';
import type { EmployeeAttendance } from './service';

function matching(rows: PhoneRow[], employee: string) {
  return rows.filter(
    (r) =>
      r.kind === 'record' &&
      r.input.section === 'attendance' &&
      r.input.employeeId === employee,
  );
}

export function attendanceSession(employee: string) {
  const write = phoneDraftWriter();
  return {
    async read() {
      return matching(await phoneRows(), employee).filter(
        (r) => r.state === 'draft' && !r.recovery,
      );
    },
    async queue(values: EmployeeAttendance, token: string) {
      await write((current) => {
        const prior = matching(current, employee).filter(
          (r) => r.input.date === values.date,
        );
        const row = prior[0];
        if (
          !token ||
          values.employeeId !== employee ||
          prior.length !== 1 ||
          !row ||
          row.recovery ||
          row.state !== 'draft' ||
          row.input.token !== token ||
          row.input.status !== values.status ||
          row.input.notes !== values.notes
        )
          throw Error('Save the latest attendance draft first.');
        row.input.confirmedToken = token;
        row.label = 'Attendance · ' + values.date;
        row.state = 'pending';
      });
    },
    async save(values: EmployeeAttendance, token: string) {
      if (values.employeeId !== employee) throw Error('Employee changed');
      const next = crypto.randomUUID();
      const rows = await write((current) => {
        const prior = matching(current, employee).filter(
          (r) => r.input.date === values.date,
        );
        const old = prior[0];
        if (
          prior.length > 1 ||
          (old && (old.recovery || old.state !== 'draft')) ||
          (old ? !token || old.input.token !== token : token)
        )
          throw Error('Reopen the saved attendance draft for this date.');
        const row: PhoneRow = {
          key: old?.key ?? crypto.randomUUID(),
          kind: 'record',
          state: 'draft',
          created: Date.now(),
          label: 'Attendance draft · ' + values.date,
          input: { section: 'attendance', ...values, token: next },
        };
        if (old) current[current.indexOf(old)] = row;
        else current.push(row);
      });
      return {
        token: next,
        rows: matching(rows, employee).filter(
          (r) => r.state === 'draft' && !r.recovery,
        ),
      };
    },
  };
}
