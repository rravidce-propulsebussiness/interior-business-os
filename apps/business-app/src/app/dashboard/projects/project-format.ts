export function stringValue(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}
export function shortDate(value: unknown) {
  const text = stringValue(value);
  if (!text) return 'Not scheduled';
  const time = new Date(text);
  return Number.isNaN(time.getTime())
    ? 'Not scheduled'
    : new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      }).format(time);
}
export function pretty(value: unknown) {
  return stringValue(value)
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatMoney(value: number | null) {
  return value === null
    ? '—'
    : new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
      }).format(value);
}
