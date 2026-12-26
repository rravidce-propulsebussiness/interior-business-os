import { calendarDate } from './calendar-date.ts';
import type { WorkspaceData } from './workspace-types.ts';

export const attendanceStatuses = ['present', 'absent', 'leave', 'half_day'];

export function attendanceKey(employeeId: string, date: string) {
  if (
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(employeeId) ||
    !calendarDate(date)
  )
    return null;
  return employeeId + ':' + date;
}

export function attendanceReview(
  employeeId: string,
  date: string,
  data: WorkspaceData,
) {
  if (!attendanceKey(employeeId, date)) return null;
  const { status, notes } = data;
  if (
    typeof status !== 'string' ||
    !attendanceStatuses.includes(status) ||
    typeof notes !== 'string' ||
    notes.trim().length > 300
  )
    return null;
  return { employeeId, date, status, notes: notes.trim() };
}
