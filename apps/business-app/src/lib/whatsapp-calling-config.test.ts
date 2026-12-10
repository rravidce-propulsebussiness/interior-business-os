import { describe, expect, it } from 'vitest';
import {
  callPermissionMessage,
  disableSipPayload,
  isApprovedCallPermissionTemplate,
  sipCallingPayload,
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
