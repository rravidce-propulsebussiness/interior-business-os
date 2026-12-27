import { calendarDate } from './calendar-date.ts';

export function leadFollowUpDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = value.trim();
  return calendarDate(date) ? date : null;
}
