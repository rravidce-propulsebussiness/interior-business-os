import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { privateHeaders, whatsappContext } from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { organizationId, access } = await whatsappContext();
    const query = createOwnerProvisioningDatabase()
      .from('whatsapp_calls')
      .select('connection_id,provider_call_id,started_at')
      .eq('organization_id', organizationId)
      .eq('direction', 'USER_INITIATED')
      .eq('status', 'ringing')
      .is('ended_at', null)
      .is('assigned_user_id', null)
      .gt('started_at', new Date(Date.now() - 60000).toISOString())
      .order('started_at', { ascending: false })
      .limit(1);
    if (access.line) query.eq('connection_id', access.line);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error('CALL_CHECK_FAILED');
    const remaining = data
      ? Math.min(60000, Date.parse(data.started_at) + 60000 - Date.now())
      : 0;
    return Response.json(
      {
        call:
          data && remaining > 0
            ? {
                connection: data.connection_id,
                id: data.provider_call_id,
                remaining,
              }
            : null,
      },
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
