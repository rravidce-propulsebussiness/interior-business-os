import type { WhatsAppInboxRow } from '@business-os/core/universal-whatsapp-read';

const mediaType = /:(image|video|audio|document|sticker|voice)\]\]$/;

export function messageText(body: string) {
  const visible = body.replace(/\[\[WA_MEDIA:[^\]\r\n]*\]\]/g, (marker) => {
    const type = mediaType.exec(marker);
    return type ? '[' + type[1] + ' attachment]' : '[attachment]';
  });
  // A shortened inbox preview may cut a media marker before its closing pair.
  return visible.replace(/\[\[WA_MEDIA:[^\r\n]*/g, '[attachment]');
}

export function conversationMatches(
  row: Pick<WhatsAppInboxRow, 'name' | 'wa_id' | 'last_message' | 'unread'>,
  search: string,
  unreadOnly: boolean,
) {
  if (unreadOnly && !row.unread) return false;
  const query = search.trim().toLowerCase();
  if (!query) return true;
  const digits = query.replace(/[+()\s-]/g, '');
  if (/^\d+$/.test(digits) && row.wa_id.includes(digits)) return true;
  return (
    row.name.toLowerCase().includes(query) ||
    messageText(row.last_message).toLowerCase().includes(query)
  );
}

export function messageDirection(direction: 'inbound' | 'outbound') {
  return direction === 'inbound' ? 'Incoming' : 'Outgoing';
}
