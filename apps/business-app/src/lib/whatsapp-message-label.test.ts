import { describe, expect, it } from 'vitest';
import {
  flowAnswers,
  messageFields,
  parseWhatsAppRichMessage,
  whatsappMessagePreview,
  whatsappPlaceholderLabel,
} from './whatsapp-message-label';

describe('WhatsApp message labels', () => {
  it('replaces raw placeholder markers with readable text', () => {
    expect(whatsappMessagePreview('[unsupported message]')).toBe(
      'Message type not supported by WhatsApp Business Platform',
    );
    expect(whatsappMessagePreview('[reaction message]')).toBe(
      'Reacted to a message',
    );
    expect(whatsappMessagePreview('[some_new_type message]')).toBe(
      'some new type message',
    );
  });

  it('summarises media with its caption', () => {
    expect(whatsappMessagePreview('[[WA_MEDIA:abc123:image]]')).toBe('Photo');
    expect(
      whatsappMessagePreview('[[WA_MEDIA:abc123:document]]\nQuote.pdf'),
    ).toBe('Document: Quote.pdf');
    expect(whatsappMessagePreview('[[WA_MEDIA:sticker123:sticker]]')).toBe(
      'Sticker',
    );
  });

  it('summarises structured WhatsApp message types', () => {
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:location]]\n{"type":"location","location":{"name":"Site","address":"Kukatpally"}}',
      ),
    ).toBe('Site · Kukatpally');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:reaction]]\n{"type":"reaction","reaction":{"emoji":"❤️"}}',
      ),
    ).toBe('Reaction: ❤️');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:interactive]]\n{"type":"interactive","interactive":{"list_reply":{"title":"Project estimate"}}}',
      ),
    ).toBe('Project estimate');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:contacts]]\n{"type":"contacts","contacts":[{"name":{"formatted_name":"Ravi Naik"}}]}',
      ),
    ).toBe('Contact: Ravi Naik');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:button]]\n{"type":"button","button":{"text":"Yes"}}',
      ),
    ).toBe('Yes');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:order]]\n{"type":"order","order":{"product_items":[]}}',
      ),
    ).toBe('Order received');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:future_type]]\n{"type":"future_type","future_type":{"value":"kept"}}',
      ),
    ).toBe('future type message');
    expect(
      whatsappMessagePreview(
        '[[WA_JSON:unsupported]]\n{"type":"unsupported","errors":[{"title":"Message type is not supported"}]}',
      ),
    ).toBe('Content unavailable: Message type is not supported');
    expect(
      parseWhatsAppRichMessage(
        '[[WA_JSON:order]]\n{"type":"order","order":{"product_items":[]}}',
      )?.content.product_items,
    ).toEqual([]);
    expect(parseWhatsAppRichMessage('[[WA_JSON:contacts]]\n{broken')).toBe(
      null,
    );
  });

  it('leaves normal text untouched', () => {
    expect(whatsappMessagePreview('Hi, I need a quote')).toBe(
      'Hi, I need a quote',
    );
    expect(whatsappPlaceholderLabel('[not a marker]')).toBeNull();
    expect(whatsappMessagePreview(null)).toBe('');
  });
});

describe('incoming content in conversations and offline history', () => {
  const rich = (type: string, payload: unknown) =>
    '[[WA_JSON:' + type + ']]\n' + JSON.stringify(payload);
  it('distinguishes missing content from an available sender message', () => {
    expect(
      whatsappMessagePreview(
        rich('unsupported', {
          unsupported: { raw_type: 'unknown' },
          errors: [{ code: '131051' }],
        }),
      ),
    ).toBe('WhatsApp did not include this message');
    expect(
      whatsappMessagePreview(
        rich('unsupported', {
          unsupported: { body: 'Site update' },
          errors: [{ code: '131051' }],
        }),
      ),
    ).toBe('Site update');
    expect(
      whatsappMessagePreview(
        rich('future_v2', { future_v2: { caption: 'Inspection' } }),
      ),
    ).toBe('Inspection');
    expect(whatsappMessagePreview('[[WA_JSON:interactive]]\n{bad')).toBe(
      'Message preview unavailable',
    );
    expect(whatsappMessagePreview('[constructor message]')).toBe(
      'constructor message',
    );
  });
  it('labels both permission decisions and preserves customer answers without transport fields', () => {
    for (const [response, label] of [
      ['accept', 'Call permission granted'],
      ['reject', 'Call permission declined'],
    ]) {
      expect(
        whatsappMessagePreview(
          rich('interactive', {
            interactive: { call_permission_reply: { response } },
          }),
        ),
      ).toBe(label);
    }
    const answers = {
      city: 'Sample',
      rooms: 2,
      flow_token: 'private',
      options: { balcony: false },
    };
    expect(flowAnswers(answers)).toEqual([
      'city — Sample',
      'rooms — 2',
      'options · balcony — false',
    ]);
    expect(flowAnswers(JSON.stringify(answers))).toEqual(flowAnswers(answers));
    expect(flowAnswers('{broken')).toEqual([]);
    expect(
      messageFields({
        from_user_id: 'private',
        context: { from: 'private' },
        secret: 'private',
        name: 'Customer',
      }),
    ).toEqual(['name — Customer']);
  });
});
