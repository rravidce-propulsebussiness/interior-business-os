import 'server-only';

import webpush from 'web-push';
import { sendAndroidPush } from './android-push';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { isAllowedPushEndpoint } from './whatsapp-call-push-policy';

export { isAllowedPushEndpoint } from './whatsapp-call-push-policy';

type PushSubscriptionRow = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
};

type WhatsAppPush = {
  organizationId: string;
  title: string;
  body: string;
  tag: string;
  url: string;
  eventId: string;
  ttl: number;
};

export function whatsappPushConfiguration() {
  const publicKey = process.env.WHATSAPP_VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = process.env.WHATSAPP_VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = process.env.WHATSAPP_VAPID_SUBJECT?.trim() ?? '';
  const configured =
    /^[A-Za-z0-9_-]{80,100}$/.test(publicKey) &&
    /^[A-Za-z0-9_-]{40,60}$/.test(privateKey) &&
    /^(mailto:|https:\/\/)/.test(subject);
  return { configured, publicKey, privateKey, subject };
}

function webPushStatus(error: unknown) {
  if (!error || typeof error !== 'object') return 0;
  const value = (error as { statusCode?: unknown }).statusCode;
  return typeof value === 'number' ? value : 0;
}

function pushTopic(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(-32) || 'whatsapp';
}

async function sendBrowserPush({
  organizationId,
  title,
  body,
  tag,
  url,
  eventId,
  ttl,
}: WhatsAppPush) {
  const config = whatsappPushConfiguration();
  if (!config.configured) return { sent: 0, configured: false };

  const database = createOwnerProvisioningDatabase();
  // Subscriptions are company-wide: enabling alerts once covers every current
  // and future WhatsApp number connected to the same organization.
  const subscriptions = await database
    .from('whatsapp_call_push_subscriptions')
    .select('id,user_id,endpoint,p256dh,auth_secret')
    .eq('organization_id', organizationId)
    .limit(500);
  if (subscriptions.error || !subscriptions.data?.length)
    return { sent: 0, configured: true };

  const subscriptionRows =
    subscriptions.data as unknown as PushSubscriptionRow[];
  const uniqueSubscriptions = [
    ...new Map(
      subscriptionRows.map((subscription) => [
        subscription.endpoint,
        subscription,
      ]),
    ).values(),
  ];

  const memberships = await database
    .from('organization_memberships')
    .select('user_id')
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .in('user_id', [
      ...new Set(
        uniqueSubscriptions.map((subscription) => subscription.user_id),
      ),
    ]);
  if (memberships.error) return { sent: 0, configured: true };
  const activeUsers = new Set(
    ((memberships.data ?? []) as Array<{ user_id: string }>).map(
      (membership) => membership.user_id,
    ),
  );

  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  // Keep lock-screen pushes generic. Customer identity and message content are
  // shown only after the signed-in agent opens Business OS.
  const payload = JSON.stringify({
    title,
    body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag,
    url,
    eventId,
  });

  let sent = 0;
  await Promise.allSettled(
    uniqueSubscriptions.map(async (subscription) => {
      if (
        !activeUsers.has(subscription.user_id) ||
        !isAllowedPushEndpoint(subscription.endpoint)
      )
        return;
      try {
        await webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: {
              p256dh: subscription.p256dh,
              auth: subscription.auth_secret,
            },
          },
          payload,
          { TTL: ttl, urgency: 'high', topic: pushTopic(eventId) },
        );
        sent += 1;
        await database
          .from('whatsapp_call_push_subscriptions')
          .update({ last_success_at: new Date().toISOString() })
          .eq('organization_id', organizationId)
          .eq('endpoint', subscription.endpoint);
      } catch (error) {
        const status = webPushStatus(error);
        if (status === 404 || status === 410) {
          await database
            .from('whatsapp_call_push_subscriptions')
            .delete()
            .eq('organization_id', organizationId)
            .eq('endpoint', subscription.endpoint);
        } else {
          await database
            .from('whatsapp_call_push_subscriptions')
            .update({ last_failure_at: new Date().toISOString() })
            .eq('organization_id', organizationId)
            .eq('endpoint', subscription.endpoint);
          console.warn('whatsapp.push_failed', { status });
        }
      }
    }),
  );
  return { sent, configured: true };
}

async function sendWhatsAppPush(event: WhatsAppPush) {
  const [browser, android] = await Promise.allSettled([
    sendBrowserPush(event),
    sendAndroidPush(event),
  ]);
  return {
    sent:
      (browser.status === 'fulfilled' ? browser.value.sent : 0) +
      (android.status === 'fulfilled' ? android.value : 0),
    configured: browser.status === 'fulfilled' && browser.value.configured,
  };
}

export async function sendIncomingCallPushes({
  organizationId,
  connectionId,
  callId,
  customerWaId,
}: {
  organizationId: string;
  connectionId: string;
  callId: string;
  customerWaId: string;
}) {
  void customerWaId;
  return sendWhatsAppPush({
    organizationId,
    title: 'Incoming WhatsApp call',
    body: 'Open Business OS to answer.',
    tag: `whatsapp-call-${callId}`,
    url: `/dashboard/whatsapp?tab=calling&connectionId=${encodeURIComponent(
      connectionId,
    )}&call=${encodeURIComponent(callId)}`,
    eventId: callId,
    ttl: 60,
  });
}

export async function sendIncomingMessagePushes({
  organizationId,
  connectionId,
  messageId,
}: {
  organizationId: string;
  connectionId: string;
  messageId: string;
}) {
  return sendWhatsAppPush({
    organizationId,
    title: 'New WhatsApp message',
    body: 'Open Business OS to view the message.',
    tag: `whatsapp-message-${messageId}`,
    url: `/dashboard/whatsapp?tab=chats&connectionId=${encodeURIComponent(
      connectionId,
    )}`,
    eventId: messageId,
    ttl: 300,
  });
}
