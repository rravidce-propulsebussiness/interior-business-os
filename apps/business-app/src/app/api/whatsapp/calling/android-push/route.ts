import { z } from 'zod';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { androidPushCredentials } from '@/lib/android-push-config';
import {
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';

const payload = z
  .object({
    action: z.enum(['subscribe', 'unsubscribe', 'status']),
    token: z
      .string()
      .min(20)
      .max(4096)
      .regex(/^[A-Za-z0-9:_-]+$/),
  })
  .strict();

// Registering a device grants no access to messages. Each delivery is
// independently checked by the WhatsApp recipient RPC or the CRM read policy.
async function deviceContext() {
  try {
    return await whatsappContext();
  } catch (error) {
    const { crmServices } = await import('../../../../dashboard/crm/service');
    const s = await crmServices('lead.view').catch(() => null);
    if (!s) throw error;
    return { organizationId: s.org, client: s.client };
  }
}
export async function GET() {
  try {
    await deviceContext();
    return Response.json(
      { configured: Boolean(androidPushCredentials()) },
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
        { message: 'Invalid origin.' },
        { status: 403, headers: privateHeaders },
      );
    if (Number(request.headers.get('content-length') ?? 0) > 8192)
      return Response.json(
        { message: 'Invalid request.' },
        { status: 413, headers: privateHeaders },
      );
    const parsed = payload.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return Response.json(
        { message: 'Invalid device registration.' },
        { status: 400, headers: privateHeaders },
      );
    const { organizationId, client } = await deviceContext();
    const { data, error } = await client.auth.getUser();
    if (error || !data.user)
      return Response.json(
        { message: 'Sign in again.' },
        { status: 401, headers: privateHeaders },
      );
    const userId = data.user.id;
    const mobileScope = userId + ':' + organizationId;
    const database = createOwnerProvisioningDatabase();
    const { action, token } = parsed.data;
    if (action === 'unsubscribe') {
      const result = await database
        .from('android_push_devices')
        .delete()
        .eq('token', token)
        .eq('user_id', userId);
      if (result.error) throw new Error('ANDROID_PUSH_DELETE_FAILED');
      return Response.json(
        { subscribed: false, mobileScope },
        { headers: privateHeaders },
      );
    }
    if (!androidPushCredentials())
      return Response.json(
        { configured: false, subscribed: false },
        { status: 503, headers: privateHeaders },
      );
    if (action === 'status') {
      const result = await database
        .from('android_push_devices')
        .select('token')
        .eq('token', token)
        .eq('organization_id', organizationId)
        .eq('user_id', userId)
        .maybeSingle();
      if (result.error) throw new Error('ANDROID_PUSH_STATUS_FAILED');
      return Response.json(
        { configured: true, subscribed: Boolean(result.data), mobileScope },
        { headers: privateHeaders },
      );
    }
    const result = await database.from('android_push_devices').upsert(
      {
        token,
        organization_id: organizationId,
        user_id: userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'token' },
    );
    if (result.error) throw new Error('ANDROID_PUSH_SAVE_FAILED');
    return Response.json(
      { configured: true, subscribed: true, mobileScope },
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
