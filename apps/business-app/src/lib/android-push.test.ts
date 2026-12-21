import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendAndroidPush, stopAndroidRing } from './android-push';

const db = vi.hoisted(() => ({
  devices: [
    { user_id: 'permitted', token: 'phone-one' },
    { user_id: 'other', token: 'phone-two' },
  ],
  recipients: ['permitted'],
  remove: vi.fn(),
  auth: vi.fn(),
  request: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('./android-push-config', () => ({
  androidPushCredentials: () => ({ projectId: 'app' }),
  androidPushAccessToken: db.auth,
}));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      gte() {
        return this;
      },
      limit: async () => ({ data: db.devices }),
      delete() {
        db.remove();
        return this;
      },
    }),
    rpc: async () => ({ data: db.recipients }),
  }),
}));

const event = {
  organizationId: 'company',
  url: '/dashboard/whatsapp?tab=chats&connectionId=line',
  eventId: 'm1',
  tag: 'whatsapp-message-m1',
  ttl: 300,
};
const sent = () => JSON.parse(db.request.mock.calls[0]?.[1].body).message;
beforeEach(() => {
  db.auth.mockReset().mockResolvedValue('test-access');
  db.recipients = ['permitted'];
  db.request.mockReset().mockResolvedValue(Response.json({ name: 'accepted' }));
  db.remove.mockClear();
  vi.stubGlobal('fetch', db.request);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('sends one system-displayable alert to an authorized phone with the foreground and tap paths intact', async () => {
  expect(await sendAndroidPush(event)).toBe(1);
  expect(db.request).toHaveBeenCalledTimes(1);
  const message = sent();
  expect(message.token).toBe('phone-one');
  expect(message.notification).toEqual({
    title: 'New WhatsApp message',
    body: 'Open Business OS to view the message.',
  });
  expect(message.android).toEqual({
    priority: 'HIGH',
    ttl: '300s',
    notification: {
      channel_id: 'business_os_messages',
      sound: 'default',
      visibility: 'PRIVATE',
      notification_priority: 'PRIORITY_HIGH',
      tag: event.tag,
    },
  });
  expect(message.data).toEqual({
    kind: 'message',
    path: event.url,
    notification_path: event.url,
    eventId: 'm1',
    expires: expect.any(String),
  });
});
it('keeps incoming calls and ring cancellation data-only for native call handling', async () => {
  const url = '/dashboard/whatsapp?tab=calling&connectionId=line&call=call1';
  await sendAndroidPush({
    ...event,
    tag: 'whatsapp-call-call1',
    ttl: 60,
    url,
    eventId: 'call1',
  });
  expect(sent().data.kind).toBe('call');
  expect(sent().notification).toBeUndefined();
  expect(sent().android).toEqual({ priority: 'HIGH', ttl: '60s' });
  db.request.mockClear();
  await stopAndroidRing('company', 'line', 'call1');
  expect(sent().data.kind).toBe('stop');
  expect(sent().notification).toBeUndefined();
  expect(sent().android).toEqual({ priority: 'HIGH', ttl: '90s' });
});
it('never dispatches after access is removed or token authorization fails', async () => {
  db.recipients = [];
  expect(await sendAndroidPush(event)).toBe(0);
  expect(db.auth).not.toHaveBeenCalled();
  db.recipients = ['permitted'];
  db.auth.mockRejectedValue(new Error('offline'));
  expect(await sendAndroidPush(event)).toBe(0);
  expect(db.request).not.toHaveBeenCalled();
});
it('counts only accepted alerts across phones and removes only unregistered tokens', async () => {
  db.recipients = ['permitted', 'other'];
  db.request.mockResolvedValueOnce(
    Response.json(
      { error: { details: [{ errorCode: 'UNREGISTERED' }] } },
      { status: 404 },
    ),
  );
  expect(await sendAndroidPush(event)).toBe(1);
  expect(db.request).toHaveBeenCalledTimes(2);
  expect(db.remove).toHaveBeenCalledTimes(1);
  db.request.mockRejectedValueOnce(new Error('timeout'));
  expect(await sendAndroidPush(event)).toBe(1);
  expect(db.remove).toHaveBeenCalledTimes(1);
});
