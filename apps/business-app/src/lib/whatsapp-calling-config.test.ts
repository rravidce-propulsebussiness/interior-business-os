import { voiceSession, voiceFeatures, voiceType } from './whatsapp-voice';
import { describe, expect, it } from 'vitest';
import {
  callPermissionMessage,
  disableSipPayload,
  isApprovedCallPermissionTemplate,
  isFixedCallPermissionTemplate,
  selectCallPermissionTemplate,
  sipCallingPayload,
  type CallPermissionTemplate,
} from './whatsapp-calling-config';

describe('WhatsApp calling configuration', () => {
  it('uses the native interactive permission request inside the service window', () => {
    expect(
      callPermissionMessage({ waId: '919876543210', windowOpen: true }),
    ).toMatchObject({
      type: 'interactive',
      interactive: {
        type: 'call_permission_request',
        action: { name: 'call_permission_request' },
      },
    });
  });

  it('uses an approved template outside the service window', () => {
    expect(
      callPermissionMessage({
        waId: '919876543210',
        windowOpen: false,
        template: { name: 'call_consent', language: 'en_US' },
      }),
    ).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: { name: 'call_consent', language: { code: 'en_US' } },
    });
  });

  it('recognizes only approved call-permission templates', () => {
    expect(
      isApprovedCallPermissionTemplate({
        name: 'call_consent',
        language: 'en_US',
        status: 'APPROVED',
        components: [{ type: 'CALL_PERMISSION_REQUEST' }],
      }),
    ).toBe(true);
    expect(
      isApprovedCallPermissionTemplate({
        name: 'ordinary',
        language: 'en_US',
        status: 'APPROVED',
        components: [{ type: 'BODY' }],
      }),
    ).toBe(false);
  });

  it('builds an exclusive SIP configuration with lifecycle webhooks', () => {
    expect(
      sipCallingPayload({
        hostname: 'pbx.example.com',
        port: 5061,
        requestUriUserParams: { tgrp: 'sales' },
      }),
    ).toMatchObject({
      calling: {
        status: 'ENABLED',
        sip: {
          status: 'ENABLED',
          webhook_delivery: 'ENABLED',
          servers: [
            {
              hostname: 'pbx.example.com',
              port: 5061,
              request_uri_user_params: { tgrp: 'sales' },
            },
          ],
        },
      },
    });
    expect(disableSipPayload()).toEqual({
      calling: { sip: { status: 'DISABLED' } },
    });
  });
});

describe('automatic call permission template selection', () => {
  const template: CallPermissionTemplate = {
    name: 'call_permission_request',
    language: 'en_US',
    status: 'APPROVED',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'Request a call' },
      { type: 'BODY', text: 'May our team call you on WhatsApp?' },
      { type: 'CALL_PERMISSION_REQUEST' },
    ],
  };

  it('chooses the conventional approved default before ambiguous alternatives', () => {
    const other = { ...template, name: 'sales_callback', language: 'hi' };
    expect(selectCallPermissionTemplate([other, template])).toBe(template);
    expect(
      selectCallPermissionTemplate([other, template], {
        name: other.name,
        language: other.language,
      }),
    ).toBe(other);
  });

  it('uses an unambiguous approved template if there is no conventional default', () => {
    const only = { ...template, name: 'customer_callback', language: 'en' };
    expect(selectCallPermissionTemplate([only])).toBe(only);
    expect(
      selectCallPermissionTemplate([only, { ...only, language: 'hi' }]),
    ).toBeNull();
  });

  it('does not guess a missing configured name or language', () => {
    expect(
      selectCallPermissionTemplate([template], { name: template.name }),
    ).toBeNull();
    expect(
      selectCallPermissionTemplate([template], { language: template.language }),
    ).toBeNull();
  });

  it.each([
    { type: 'BODY', text: 'Hello {{1}}' },
    { type: 'HEADER', format: 'TEXT', text: 'For {{customer_name}}' },
    { type: 'HEADER', format: 'VIDEO' },
    { type: 'HEADER', format: 'DOCUMENT' },
    { type: 'BUTTONS' },
  ])('excludes templates requiring additional components: %j', (component) => {
    expect(
      isFixedCallPermissionTemplate({
        ...template,
        components: [component, { type: 'CALL_PERMISSION_REQUEST' }],
      }),
    ).toBe(false);
  });

  it('never selects a rejected or ordinary messaging template', () => {
    expect(
      selectCallPermissionTemplate([
        { ...template, status: 'REJECTED' },
        { ...template, components: [{ type: 'BODY', text: 'Hello' }] },
      ]),
    ).toBeNull();
    expect(isFixedCallPermissionTemplate(template)).toBe(true);
  });
});

describe('optional voice features', () => {
  it('requires explicit activation for one company and number', () => {
    const off = { record: false, cloud: false, assist: false };
    const env = {
      BUSINESS_VOICE_ORG_ID: 'org',
      BUSINESS_VOICE_LINE_ID: 'a',
      OPENAI_API_KEY: 'test',
      EXOTEL_SID: 'account',
      EXOTEL_KEY: 'key',
      EXOTEL_TOKEN: 'token',
      EXOTEL_FLOW_ID: '123',
      EXOTEL_PHONE: '1234567890',
    };
    expect(voiceFeatures('org', 'a', env)).toEqual(off);
    const active = {
      ...env,
      BUSINESS_RECORDING_ENABLED: 'true',
      BUSINESS_AI_ENABLED: 'true',
      EXOTEL_FLOW_APPROVED: 'true',
    };
    expect(voiceFeatures('other', 'a', active)).toEqual(off);
    expect(voiceFeatures('org', 'b', active)).toEqual(off);
    expect(voiceFeatures('org', 'a', active)).toEqual({
      record: true,
      assist: true,
      cloud: true,
    });
  });
  it('keeps suggestions silent and enables human handoff on voice sessions', () => {
    expect(voiceSession('assist').output_modalities).toEqual(['text']);
    expect(voiceSession('agent').tools?.[0]?.name).toBe('handoff');
  });
  it('rejects text files and recognizes WebM and phone recordings', () => {
    expect(voiceType(Buffer.from('<html>'))).toBeNull();
    expect(voiceType(new Uint8Array([26, 69, 223, 163]))).toBe('audio/webm');
    expect(voiceType(Buffer.from('0000ftypM4A '))).toBe('audio/mp4');
  });
});
