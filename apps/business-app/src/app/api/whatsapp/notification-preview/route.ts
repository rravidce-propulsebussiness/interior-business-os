import { z } from 'zod';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { whatsappContext, privateHeaders } from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';

export const dynamic = 'force-dynamic';
const schema = z.object({
  kind: z.enum(['call', 'message']),
  connectionId: z.string().uuid(),
  eventId: z.string().min(1).max(512),
});
const missing = () =>
  Response.json({}, { status: 404, headers: privateHeaders });
const clean = (text: string, max: number) =>
  Array.from(
    text
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');
export async function GET(request: Request) {
  try {
    const parsed = schema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success) return missing();
    const { organizationId } = await whatsappContext(
      'automation.manage',
      parsed.data.connectionId,
    );
    const { kind, connectionId, eventId } = parsed.data;
    const db = createOwnerProvisioningDatabase();
    const contacts = db
      .from('whatsapp_contacts')
      .select('id,wa_id,display_name')
      .eq('organization_id', organizationId)
      .eq('connection_id', connectionId);
    let body = 'Incoming WhatsApp call';
    let number = '';
    if (kind === 'call') {
      const { data, error } = await db
        .from('whatsapp_calls')
        .select('customer_wa_id')
        .eq('organization_id', organizationId)
        .eq('connection_id', connectionId)
        .eq('provider_call_id', eventId)
        .eq('direction', 'USER_INITIATED')
        .gt('started_at', new Date(Date.now() - 120000).toISOString())
        .maybeSingle();
      if (error || !data || !/^\d{5,32}$/.test(data.customer_wa_id))
        return missing();
      number = data.customer_wa_id;
      contacts.eq('wa_id', number);
    } else {
      const { data, error } = await db
        .from('whatsapp_messages')
        .select('contact_id,message_type,body')
        .eq('organization_id', organizationId)
        .eq('connection_id', connectionId)
        .eq('provider_message_id', eventId)
        .eq('direction', 'inbound')
        .gt('created_at', new Date(Date.now() - 600000).toISOString())
        .maybeSingle();
      if (error || !data) return missing();
      contacts.eq('id', data.contact_id);
      const labels: Record<string, string> = {
        image: 'Photo',
        audio: 'Audio',
        video: 'Video',
        document: 'Document',
        sticker: 'Sticker',
        location: 'Location',
        contacts: 'Contact',
        reaction: 'Reaction',
      };
      body =
        (data.message_type === 'text'
          ? clean(data.body, 240)
          : labels[data.message_type]) || 'New WhatsApp message';
    }
    const { data: contact, error } = await contacts.maybeSingle();
    if (error || (!contact && !number)) return missing();
    const waId = contact?.wa_id || number;
    const name = clean(contact?.display_name || '', 80);
    return Response.json(
      {
        title: name && name !== waId ? name : '+' + waId,
        body,
        waId,
        contactId: contact?.id ?? '',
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
