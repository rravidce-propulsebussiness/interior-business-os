export function indiaMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).formatToParts(now);
  const value = (key: string) =>
    parts.find((x) => x.type === key)?.value ?? '01';
  return value('year') + '-' + value('month');
}
