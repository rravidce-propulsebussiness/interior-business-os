import { z } from 'zod';
import {
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import {
  isAllowedPushEndpoint,
  whatsappPushConfiguration,
} from '@/lib/whatsapp-call-push';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';

const subscriptionSchema = z
  .object({
    action: z.literal('subscribe'),
    connectionId: z.string().uuid(),
    subscription: z.object({
      endpoint: z.string().max(2048),
      expirationTime: z.number().nullable().optional(),
      keys: z.object({
        p256dh: z.string().min(40).max(512),
        auth: z.string().min(8).max(256),
      }),
    }),
  })
  .strict();
const unsubscribeSchema = z
  .object({
    action: z.literal('unsubscribe'),
    endpoint: z.string().max(2048),
  })
  .strict();

export async function GET() {
  try {
    await whatsappContext('automation.manage');
    const config = whatsappPushConfiguration();
    return Response.json(
      { configured: config.configured, publicKey: config.publicKey },
      { headers: privateHeaders },
    );
  } catch (error) {
    const failure = whatsappFailure(error);
    return Response.json(failure.body, {
      status: failure.status,
      headers: privateHeaders,
    });
  }
}

export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request))
      return Response.json(
        { message: 'Request origin was not accepted.' },
        { status: 403, headers: privateHeaders },
      );
    if (Number(request.headers.get('content-length') ?? 0) > 12000)
      return Response.json(
        { message: 'Push subscription is too large.' },
        { status: 413, headers: privateHeaders },
      );
    const raw = await request.json().catch(() => null);
    const subscribe = subscriptionSchema.safeParse(raw);
    const unsubscribe = unsubscribeSchema.safeParse(raw);
    if (!subscribe.success && !unsubscribe.success)
      return Response.json(
        { message: 'Invalid push subscription.' },
        { status: 400, headers: privateHeaders },
      );
    const { organizationId, client } =
      await whatsappContext('automation.manage');
    if (subscribe.success) {
      const data = subscribe.data;
      if (!isAllowedPushEndpoint(data.subscription.endpoint))
        return Response.json(
          { message: 'This browser push service is not supported.' },
          { status: 400, headers: privateHeaders },
        );
      const saved = await client.rpc('whatsapp_call_push_save', {
        p_organization_id: organizationId,
        p_connection_id: data.connectionId,
        p_endpoint: data.subscription.endpoint,
        p_p256dh: data.subscription.keys.p256dh,
        p_auth_secret: data.subscription.keys.auth,
        p_user_agent: (request.headers.get('user-agent') ?? '').slice(0, 500),
      });
      if (saved.error) throw new Error('WHATSAPP_CALL_PUSH_SAVE_FAILED');
      return Response.json({ subscribed: true }, { headers: privateHeaders });
    }
    if (!unsubscribe.success)
      return Response.json(
        { message: 'Invalid push subscription.' },
        { status: 400, headers: privateHeaders },
      );
    const endpoint = unsubscribe.data.endpoint;
    if (!isAllowedPushEndpoint(endpoint))
      return Response.json(
        { message: 'Invalid push endpoint.' },
        { status: 400, headers: privateHeaders },
      );
    const removed = await client.rpc('whatsapp_call_push_delete', {
      p_organization_id: organizationId,
      p_endpoint: endpoint,
    });
    if (removed.error) throw new Error('WHATSAPP_CALL_PUSH_DELETE_FAILED');
    return Response.json({ subscribed: false }, { headers: privateHeaders });
  } catch (error) {
    const failure = whatsappFailure(error);
    return Response.json(failure.body, {
      status: failure.status,
      headers: privateHeaders,
    });
  }
}
