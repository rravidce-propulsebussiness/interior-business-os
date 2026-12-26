export function calendarDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(time)) return false;
  return new Date(time).toISOString().startsWith(value);
}
