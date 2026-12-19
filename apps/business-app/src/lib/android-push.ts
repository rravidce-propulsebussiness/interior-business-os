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
  if (!config) return 0;
  const database = createOwnerProvisioningDatabase();
  const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
  const devices = await database
    .from('android_push_devices')
    .select('token,user_id')
    .eq('organization_id', event.organizationId)
    .gte('updated_at', cutoff)
    .limit(500);
  if (devices.error || !devices.data?.length) return 0;
  const memberships = await database
    .from('organization_memberships')
    .select('user_id')
    .eq('organization_id', event.organizationId)
    .eq('status', 'active')
    .in('user_id', [...new Set(devices.data.map((device) => device.user_id))]);
  if (memberships.error) return 0;
  const active = new Set(memberships.data.map((member) => member.user_id));
  const accessToken = await androidPushAccessToken(config);
  const kind =
    event.tag === 'stop'
      ? 'stop'
      : event.tag.startsWith('whatsapp-call-')
        ? 'call'
        : 'message';
  let sent = 0;
  // Bound concurrent network calls; never include customer identity or text.
  for (let i = 0; i < devices.data.length; i += 20) {
    await Promise.allSettled(
      devices.data.slice(i, i + 20).map(async (device) => {
        if (!active.has(device.user_id)) return;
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
                data: {
                  kind,
                  path: event.url,
                  eventId: event.eventId,
                  expires: String(Date.now() + event.ttl * 1000),
                },
                android: { priority: 'HIGH', ttl: `${event.ttl}s` },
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
