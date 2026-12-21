import 'server-only';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import {
  androidPushAccessToken,
  androidPushCredentials,
} from './android-push-config';

type AndroidEvent = {
  organizationId: string;
  url: string;
  eventId: string;
  ttl: number;
  tag: string;
};

export async function sendAndroidPush(event: AndroidEvent) {
  const config = androidPushCredentials();
  if (!config) {
    console.warn('android.push_unavailable', { stage: 'configuration' });
    return 0;
  }
  const database = createOwnerProvisioningDatabase();
  const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
  const devices = await database
    .from('android_push_devices')
    .select('token,user_id')
    .eq('organization_id', event.organizationId)
    .gte('updated_at', cutoff)
    .limit(500);
  if (devices.error) {
    console.warn('android.push_unavailable', { stage: 'device_lookup' });
    return 0;
  }
  if (!devices.data?.length) return 0;
  const p_org = event.organizationId;
  const p_line = new URL(
    event.url,
    'https://business.invalid',
  ).searchParams.get('connectionId');
  if (!p_line) return 0;
  const recipients = await database.rpc('whatsapp_push_recipients', {
    p_org,
    p_line,
  });
  if (recipients.error) {
    console.warn('android.push_unavailable', { stage: 'access_check' });
    return 0;
  }
  const active = new Set(recipients.data ?? []);
  const targets = devices.data.filter((device) => active.has(device.user_id));
  if (!targets.length) return 0;
  const accessToken = await androidPushAccessToken(config).catch(() => {
    console.warn('android.push_unavailable', { stage: 'firebase_auth' });
    return null;
  });
  if (!accessToken) return 0;
  const kind =
    event.tag === 'stop'
      ? 'stop'
      : event.tag.startsWith('whatsapp-call-')
        ? 'call'
        : 'message';
  // FCM displays notification + data messages itself when the app is in
  // the background. Foreground delivery still goes to BusinessMessagingService.
  // Calls and stop events must always reach its native ringing logic.
  const chat = kind === 'message';
  const display = chat
    ? {
        title: 'New WhatsApp message',
        body: 'Open Business OS to view the message.',
      }
    : undefined;
  let sent = 0;
  // Bound concurrent network calls; never include customer identity or text.
  for (let i = 0; i < targets.length; i += 20) {
    await Promise.allSettled(
      targets.slice(i, i + 20).map(async (device) => {
        const response = await fetch(
          `https://fcm.googleapis.com/v1/projects/${config.projectId}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(10000),
            body: JSON.stringify({
              message: {
                token: device.token,
                ...(display ? { notification: display } : {}),
                data: {
                  kind,
                  path: event.url,
                  ...(chat ? { notification_path: event.url } : {}),
                  eventId: event.eventId,
                  expires: String(Date.now() + event.ttl * 1000),
                },
                android: {
                  priority: 'HIGH',
                  ttl: `${event.ttl}s`,
                  ...(chat
                    ? {
                        notification: {
                          channel_id: 'business_os_messages',
                          sound: 'default',
                          visibility: 'PRIVATE',
                          notification_priority: 'PRIORITY_HIGH',
                          tag: event.tag,
                        },
                      }
                    : {}),
                },
              },
            }),
          },
        );
        if (response.ok) {
          sent += 1;
          return;
        }
        const body = (await response.json().catch(() => null)) as {
          error?: { details?: Array<{ errorCode?: string }> };
        } | null;
        console.warn('android.push_rejected', {
          kind,
          status: response.status,
        });
        if (
          response.status === 404 &&
          body?.error?.details?.some(
            (detail) => detail.errorCode === 'UNREGISTERED',
          )
        ) {
          await database
            .from('android_push_devices')
            .delete()
            .eq('token', device.token)
            .eq('organization_id', event.organizationId)
            .eq('user_id', device.user_id);
        }
      }),
    );
  }
  // This counts FCM acceptance only. Never log tokens, message IDs or customers.
  console.info('android.push_result', {
    kind,
    attempted: targets.length,
    accepted: sent,
  });
  return sent;
}

export function stopAndroidRing(
  organizationId: string,
  connectionId: string,
  callId: string,
) {
  return sendAndroidPush({
    organizationId,
    eventId: callId,
    tag: 'stop',
    ttl: 90,
    url:
      '/dashboard/whatsapp?tab=calling&connectionId=' +
      encodeURIComponent(connectionId) +
      '&call=' +
      encodeURIComponent(callId),
  });
}
