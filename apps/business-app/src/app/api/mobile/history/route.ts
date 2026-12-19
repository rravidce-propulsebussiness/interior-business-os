import { z } from 'zod';
import { DomainError } from '@business-os/shared';
import {
  whatsappContext,
  privateHeaders as headers,
} from '@/lib/whatsapp-cloud';
import { chatText, mediaRef } from '../../../../lib/mobile-chat';
const query = z.object({
  connectionId: z.uuid(),
  waId: z.string().regex(/^[1-9]\d{7,14}$/),
  before: z.uuid().optional(),
});
const fail = (status: number) => Response.json({}, { status, headers });
export async function GET(request: Request) {
  try {
    const parsed = query.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success) return fail(400);
    const { connectionId, waId, before } = parsed.data;
    const {
      userId,
      organizationId: org,
      client,
    } = await whatsappContext('automation.view');
    const lookup = await client
      .from('whatsapp_contacts')
      .select('id,wa_id,display_name')
      .eq('organization_id', org)
      .eq('connection_id', connectionId)
      .eq('wa_id', waId)
      .maybeSingle();
    if (lookup.error) return fail(503);
    const contact = lookup.data;
    if (!contact) return fail(404);
    const base = () =>
      client
        .from('whatsapp_messages')
        .select('id,direction,message_type,body,status,occurred_at')
        .eq('organization_id', org)
        .eq('connection_id', connectionId)
        .eq('contact_id', contact.id);
    let messages = base();
    if (before) {
      const anchor = await base().eq('id', before).maybeSingle();
      if (anchor.error) return fail(503);
      if (!anchor.data) return fail(404);
      const time = anchor.data.occurred_at;
      if (!/^[0-9T.:+Z-]+$/.test(time)) return fail(422);
      messages = messages.or(
        `occurred_at.lt.${time},and(occurred_at.eq.${time},id.lt.${before})`,
      );
    }
    const result = await messages
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(101);
    if (result.error) return fail(503);
    const rows = result.data
      .slice(0, 100)
      .reverse()
      .map((m) => {
        const attachment = mediaRef(m.message_type, m.body);
        return {
          id: m.id,
          direction: m.direction,
          type: m.message_type,
          occurred_at: m.occurred_at,
          status: m.status,
          body: chatText(m.body, m.message_type),
          ...(attachment ? { attachment: attachment.name } : {}),
        };
      });
    return Response.json(
      {
        mobileScope: userId + ':' + org,
        contact: { wa_id: waId, name: contact.display_name || '+' + waId },
        rows,
        older: result.data.length > 100 ? rows[0]?.id : '',
      },
      { headers },
    );
  } catch (e) {
    return fail(
      e instanceof DomainError
        ? e.code === 'UNAUTHENTICATED'
          ? 401
          : 403
        : 503,
    );
  }
}
