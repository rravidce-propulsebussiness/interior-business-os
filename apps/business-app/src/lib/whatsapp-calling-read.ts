import 'server-only';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { eventForConnection } from './whatsapp-calling-events';

/** Existing recent webhook projection. Callers must establish current org/line
 * authority first. The window is deliberately partial and has no write effect.
 */
export async function recentWhatsAppCallEvents(
  organizationId: string,
  connection: { id: string; waba_id: string; phone_number_id: string },
  minutes: number,
  options: { providerMetadataOnly?: boolean } = {},
) {
  const cutoff = new Date(Date.now() - minutes * 60_000).toISOString();
  const { data, error } = await createOwnerProvisioningDatabase()
    .from('whatsapp_webhook_events')
    .select('payload,received_at')
    .eq('organization_id', organizationId)
    .eq('waba_id', connection.waba_id)
    .gte('received_at', cutoff)
    .order('received_at', { ascending: false })
    .limit(300);
  if (error) throw new Error('WHATSAPP_CALL_EVENT_READ_FAILED');
  return ((data ?? []) as Array<{ payload: unknown }>).flatMap((row) => {
    // Local outbound tracking rows predate this facade and carry no provider
    // phone metadata. They cannot attest a historical reviewed-line mapping.
    if (
      options.providerMetadataOnly &&
      row.payload &&
      typeof row.payload === 'object' &&
      (row.payload as Record<string, unknown>).kind === 'outbound_call'
    )
      return [];
    return eventForConnection(
      row.payload,
      connection.phone_number_id,
      connection.id,
    );
  });
}

/** Preserve the existing unclaimed incoming-call query and remaining lifetime.
 * The universal adapter always supplies its explicitly reviewed connection.
 */
export async function incomingWhatsAppCall(
  organizationId: string,
  connectionId?: string | null,
) {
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
  if (connectionId) query.eq('connection_id', connectionId);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error('CALL_CHECK_FAILED');
  const remaining = data
    ? Math.min(60000, Date.parse(data.started_at) + 60000 - Date.now())
    : 0;
  return data && remaining > 0
    ? { connection: data.connection_id, id: data.provider_call_id, remaining }
    : null;
}
