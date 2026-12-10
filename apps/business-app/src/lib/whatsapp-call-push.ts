import 'server-only';

import webpush from 'web-push';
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
  const config = whatsappPushConfiguration();
  if (!config.configured) return { sent: 0, configured: false };

  const database = createOwnerProvisioningDatabase();
  const subscriptions = await database
    .from('whatsapp_call_push_subscriptions')
    .select('id,user_id,endpoint,p256dh,auth_secret')
    .eq('organization_id', organizationId)
    .eq('connection_id', connectionId)
    .limit(200);
  if (subscriptions.error || !subscriptions.data?.length)
    return { sent: 0, configured: true };
  const subscriptionRows =
    subscriptions.data as unknown as PushSubscriptionRow[];

  const memberships = await database
    .from('organization_memberships')
    .select('user_id')
    .eq('organization_id', organizationId)
    .eq('status', 'active')
    .in(
      'user_id',
      subscriptionRows.map((subscription) => subscription.user_id),
    );
  if (memberships.error) return { sent: 0, configured: true };
  const activeUsers = new Set(
    ((memberships.data ?? []) as Array<{ user_id: string }>).map(
      (membership) => membership.user_id,
    ),
  );

  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  void customerWaId;
  const payload = JSON.stringify({
    title: 'Incoming WhatsApp call',
    body: 'A customer is calling.',
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: `whatsapp-call-${callId}`,
    url: `/dashboard/whatsapp?tab=calling&call=${encodeURIComponent(callId)}`,
    callId,
  });
  let sent = 0;
  await Promise.allSettled(
    subscriptionRows.map(async (subscription) => {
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
          { TTL: 90, urgency: 'high', topic: callId.slice(-32) },
        );
        sent += 1;
        await database
          .from('whatsapp_call_push_subscriptions')
          .update({ last_success_at: new Date().toISOString() })
          .eq('id', subscription.id);
      } catch (error) {
        const status = webPushStatus(error);
        if (status === 404 || status === 410) {
          await database
            .from('whatsapp_call_push_subscriptions')
            .delete()
            .eq('id', subscription.id);
        } else {
          await database
            .from('whatsapp_call_push_subscriptions')
            .update({ last_failure_at: new Date().toISOString() })
            .eq('id', subscription.id);
          console.warn('whatsapp.call_push_failed', { status });
        }
      }
    }),
  );
  return { sent, configured: true };
}
