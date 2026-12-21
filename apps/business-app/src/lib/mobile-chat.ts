import {
  parseWhatsAppRichMessage,
  whatsappMessagePreview,
} from './whatsapp-message-label';

export function chatText(body: string, type: string) {
  if (type === 'text') return body;
  const rich = parseWhatsAppRichMessage(body);
  if (rich?.type === 'interactive') {
    const { body: prompt, action } = rich.content as {
      body?: { text?: unknown };
      action?: {
        buttons?: { reply?: { title?: unknown } }[];
        sections?: { rows?: { title?: unknown }[] }[];
      };
    };
    const choices: unknown[] = [];
    if (Array.isArray(action?.buttons))
      for (const b of action.buttons) choices.push(b?.reply?.title);
    if (Array.isArray(action?.sections))
      for (const s of action.sections)
        if (Array.isArray(s?.rows))
          for (const r of s.rows) choices.push(r?.title);
    const text = [prompt?.text, ...choices]
      .filter((x): x is string => typeof x === 'string' && !!x.trim())
      .join('\n');
    if (text) return text;
  }
  return whatsappMessagePreview(body) || type;
}
export function mediaRef(type: string, body: string) {
  const parsed =
    /^\[\[WA_MEDIA:([a-zA-Z0-9._-]{1,200}):(document|image|video|audio|sticker)\]\](?:\r?\n([\s\S]*))?$/.exec(
      body,
    );
  if (!parsed || parsed[2] !== type || parsed[1] === '.' || parsed[1] === '..')
    return null;
  return { id: parsed[1]!, name: parsed[3]?.trim().slice(0, 150) || type };
}
