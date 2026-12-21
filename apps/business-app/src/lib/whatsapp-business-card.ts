// Only use visible content and explicit destinations supplied with the message.
// A template name/ID, callback payload or partial URL is not a destination.
const record = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
const text = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const list = (x: unknown) => (Array.isArray(x) ? (x as unknown[]) : []);
const rendered = (x: unknown) => text(x) || text(record(x).text);
function target(value: unknown) {
  const b = record(value);
  const options = record(b.parameters);
  const kind = (text(b.sub_type) || text(b.type) || text(b.name)).toLowerCase();
  const label =
    text(b.text) ||
    text(b.title) ||
    text(b.display_text) ||
    text(options.display_text);
  const url = text(b.url) || text(options.url);
  const number = text(b.phone_number) || text(options.phone_number);
  if (
    number &&
    ['phone_number', 'phone', 'call', 'voice_call'].includes(kind)
  ) {
    const digits = number.replace(/[ ().-]/g, '');
    if (/^\+?[1-9]\d{6,14}$/.test(digits))
      return { label: label || 'Call', href: 'tel:' + digits };
  }
  if (!/^https:\/\//i.test(url) || /[\s{}\\]/.test(url) || /%7B|%7D/i.test(url))
    return null;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password || parsed.protocol !== 'https:')
      return null;
    return { label: label || parsed.hostname, href: parsed.href };
  } catch {
    return null;
  }
}
export function businessCard(content: Record<string, unknown>) {
  const parts = list(content.components).map(record);
  const part = (kind: string) =>
    parts.find((p) => text(p.type).toLowerCase() === kind);
  const action = record(content.action);
  const buttons = [
    ...list(content.buttons),
    ...list(part('buttons')?.buttons),
    ...parts.filter((p) => text(p.type).toLowerCase() === 'button'),
    ...list(action.buttons),
    action,
  ];
  const actions = buttons
    .map(target)
    .filter((a) => a !== null)
    .slice(0, 10);
  return {
    header: rendered(content.header) || rendered(part('header')),
    body:
      rendered(content.body) || text(content.text) || rendered(part('body')),
    footer: rendered(content.footer) || rendered(part('footer')),
    actions,
  };
}
