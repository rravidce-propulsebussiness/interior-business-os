/**
 * Human-readable text for stored WhatsApp message bodies.
 *
 * Webhook ingest stores media as "[[WA_MEDIA:<id>:<kind>]]", structured
 * messages as "[[WA_JSON:<type>]]" followed by JSON, and payload-free types
 * as "[<type> message]". Raw markers must never be shown to staff as-is.
 */
const PLACEHOLDER = /^\[([a-z][a-z0-9_]{0,63}) message\]$/;
const MEDIA =
  /^\[\[WA_MEDIA:[A-Za-z0-9._-]{1,200}:(image|video|audio|document|sticker)\]\](?:\r?\n([\s\S]*))?$/;
const RICH = /^\[\[WA_JSON:([a-z][a-z0-9_]{0,63})\]\]\r?\n([\s\S]*)$/;

const TYPE_LABELS: Record<string, string> = {
  unsupported: 'Message type not supported by WhatsApp Business Platform',
  reaction: 'Reacted to a message',
  sticker: 'Sticker',
  location: 'Shared a location',
  contacts: 'Shared a contact card',
  interactive: 'Interactive reply',
  button: 'Button reply',
  order: 'Sent an order',
  system: 'WhatsApp account update',
  request_welcome: 'Opened the chat',
  ephemeral: 'Disappearing message',
  unknown: 'Message',
  image: 'Photo',
  document: 'Document',
  audio: 'Voice / audio',
  video: 'Video',
  call_permission_reply: 'Call permission reply',
  poll: 'Poll',
  poll_update: 'Poll response',
  address: 'Shared address',
  product: 'Shared product',
  referral: 'Referral',
  event: 'Event',
};

const MEDIA_LABELS: Record<string, string> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Voice / audio',
  document: 'Document',
  sticker: 'Sticker',
};

export type WhatsAppRichMessage = {
  type: string;
  payload: Record<string, unknown>;
  content: Record<string, unknown>;
};

/** Parse the bounded JSON payload stored for non-text Cloud API messages. */
export function parseWhatsAppRichMessage(
  body: string,
): WhatsAppRichMessage | null {
  const match = RICH.exec(body.trim());
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[2] ?? '') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return null;
    const payload = parsed as Record<string, unknown>;
    const nested = payload[match[1]!];
    return {
      type: match[1]!,
      payload,
      content:
        nested && typeof nested === 'object' && !Array.isArray(nested)
          ? (nested as Record<string, unknown>)
          : payload,
    };
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function asText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}
function messageLabel(type: string) {
  return Object.hasOwn(TYPE_LABELS, type)
    ? TYPE_LABELS[type]!
    : type.replace(/_/g, ' ') + ' message';
}

export function messageText(content: Record<string, unknown>) {
  const body = content.body;
  return (
    asText(body) ||
    asText(record(body).text) ||
    asText(content.text) ||
    asText(record(content.text).body) ||
    asText(content.caption) ||
    asText(content.message) ||
    asText(content.title) ||
    asText(content.description) ||
    asText(content.name) ||
    asText(content.question)
  );
}

export function permissionReply(content: Record<string, unknown>) {
  const decision = asText(record(content.call_permission_reply).response);
  switch (decision) {
    case 'accept':
      return 'Call permission granted';
    case 'reject':
    case 'decline':
      return 'Call permission declined';
    case 'revoke':
      return 'Call permission withdrawn';
    default:
      return decision ? 'Call permission reply · ' + decision : '';
  }
}

// Only user-facing fields are shown. Older stored payloads can contain
// transport identifiers or a Flow token alongside the actual answers.
export function messageFields(input: unknown) {
  const lines: string[] = [];
  const walk = (value: unknown, label: string, depth: number) => {
    if (
      depth > 6 ||
      lines.length >= 60 ||
      value === null ||
      value === undefined
    )
      return;
    if (typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (
          /^(?:from|from_user_id|id|type|raw_type|timestamp|context|errors|messaging_product|sha256|mime_type|payload|signature|token|secret|password|truncated)$|_(?:id|token|secret|key|password)$/i.test(
            key,
          )
        )
          continue;
        const next = Array.isArray(value)
          ? String(Number(key) + 1)
          : key.replaceAll('_', ' ');
        walk(child, [label, next].filter(Boolean).join(' · '), depth + 1);
      }
    } else if (['string', 'number', 'boolean'].includes(typeof value)) {
      const detail = String(value).trim();
      if (detail) lines.push(label ? label + ' — ' + detail : detail);
    }
  };
  walk(input, '', 0);
  return lines;
}

export function flowAnswers(value: unknown) {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return messageFields(record(value));
}

export function richMessagePreview(message: WhatsAppRichMessage): string {
  const { type, content } = message;
  const text = (value: unknown) =>
    typeof value === 'string' ? value.trim() : '';
  if (type === 'unsupported' || type === 'unknown') {
    const available = messageText(content);
    if (available) return available;

    const errors = Array.isArray(message.payload.errors)
      ? message.payload.errors
      : [];
    const first =
      errors[0] && typeof errors[0] === 'object' && !Array.isArray(errors[0])
        ? (errors[0] as Record<string, unknown>)
        : {};
    const reason = text(first.title) || text(first.message);
    if (String(first.code) === '131051')
      return 'WhatsApp did not include this message';
    return reason
      ? `Content unavailable: ${reason}`
      : (TYPE_LABELS.unsupported ?? 'Content unavailable from Meta');
  }
  if (type === 'call_permission_reply')
    return (
      permissionReply({ call_permission_reply: content }) || messageLabel(type)
    );
  if (type === 'reaction')
    return text(content.emoji)
      ? `Reaction: ${text(content.emoji)}`
      : 'Reaction';
  if (type === 'location') {
    return [text(content.name) || 'Shared a location', text(content.address)]
      .filter(Boolean)
      .join(' · ');
  }
  if (type === 'contacts') {
    const contacts = Array.isArray(content.contacts) ? content.contacts : [];
    const first = contacts[0] as Record<string, unknown> | undefined;
    const name = first?.name as Record<string, unknown> | undefined;
    return typeof name?.formatted_name === 'string'
      ? `Contact: ${name.formatted_name}`
      : contacts.length
        ? `Shared ${contacts.length} contact${contacts.length === 1 ? '' : 's'}`
        : 'Shared a contact';
  }
  if (type === 'order') return 'Order received';
  if (type === 'interactive') {
    const permission = permissionReply(content);
    if (permission) return permission;
    const reply =
      (content.button_reply as Record<string, unknown> | undefined) ??
      (content.list_reply as Record<string, unknown> | undefined) ??
      (content.nfm_reply as Record<string, unknown> | undefined);
    return (
      text(reply?.title) ||
      text(reply?.body) ||
      messageText(content) ||
      (content.nfm_reply ? 'Form submitted' : 'Interactive reply')
    );
  }
  if (type === 'button') return text(content.text) || 'Button reply';
  if (type === 'sticker') return 'Sticker';
  if (type === 'system') return text(content.body) || 'WhatsApp account update';
  if (type === 'request_welcome') return 'Opened the chat';
  if (type === 'ephemeral') return 'Disappearing message';
  return messageText(content) || messageLabel(type);
}

/** Placeholder label for a non-text, non-media message, or null for normal text. */
export function whatsappPlaceholderLabel(body: string): string | null {
  const match = PLACEHOLDER.exec(body.trim());
  if (!match) return null;
  const type = match[1]!;
  return messageLabel(type);
}

/** One-line preview for conversation and contact lists. */
export function whatsappMessagePreview(
  body: string | null | undefined,
): string {
  const text = (body ?? '').trim();
  if (!text) return '';
  const media = MEDIA.exec(text);
  if (media) {
    const label = MEDIA_LABELS[media[1]!] ?? 'Attachment';
    const caption = media[2]?.trim();
    return caption ? `${label}: ${caption}` : label;
  }
  const rich = parseWhatsAppRichMessage(text);
  if (rich) return richMessagePreview(rich);
  if (text.startsWith('[[WA_JSON:') || text.startsWith('[[WA_MEDIA:'))
    return 'Message preview unavailable';
  return whatsappPlaceholderLabel(text) ?? text;
}
