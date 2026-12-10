import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint } from './whatsapp-call-push-policy';

describe('WhatsApp call push endpoint validation', () => {
  it('accepts known browser push services', () => {
    expect(
      isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/example'),
    ).toBe(true);
    expect(
      isAllowedPushEndpoint(
        'https://updates.push.services.mozilla.com/wpush/v2/example',
      ),
    ).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QP/example')).toBe(
      true,
    );
  });

  it('blocks arbitrary and credentialed URLs', () => {
    expect(isAllowedPushEndpoint('https://example.com/push')).toBe(false);
    expect(
      isAllowedPushEndpoint('https://user:password@fcm.googleapis.com/push'),
    ).toBe(false);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/push')).toBe(false);
  });
});
