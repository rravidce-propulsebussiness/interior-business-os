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
  before: z
    .string()
    .regex(/^(?:call:)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
    .transform((value) => value.toLowerCase())
    .optional(),
});
const call = z.object({
  id: z.uuid(),
  direction: z.enum(['USER_INITIATED', 'BUSINESS_INITIATED']),
  status: z.string(),
  duration_seconds: z.number().int().nonnegative(),
  started_at: z.string(),
  answered_at: z.string().nullable(),
  ended_at: z.string().nullable(),
});
const history = z.object({
  contact: z.object({ wa_id: z.string(), name: z.string() }),
  rows: z.array(
    z.object({
      id: z.string(),
      direction: z.enum(['inbound', 'outbound']),
      type: z.string(),
      body: z.string(),
      status: z.string(),
      occurred_at: z.string(),
      call: call.nullable().optional(),
      reply_to: z
        .object({
          id: z.uuid(),
          direction: z.enum(['inbound', 'outbound']),
          type: z.string(),
          body: z.string(),
        })
        .optional(),
    }),
  ),
  older: z.string(),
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
    const result = await client.rpc('whatsapp_conversation_history', {
      p_organization_id: org,
      p_connection_id: connectionId,
      p_wa_id: waId,
      ...(before ? { p_before: before } : {}),
    });
    if (result.error)
      return fail(
        result.error.code === '42501'
          ? 403
          : result.error.code === 'P0002'
            ? 404
            : result.error.code === '22023'
              ? 400
              : 503,
      );
    const parsedHistory = history.safeParse(result.data);
    if (!parsedHistory.success) return fail(503);
    const page = parsedHistory.data;
    const rows = page.rows.map((m) => {
      const attachment = mediaRef(m.type, m.body);
      return {
        id: m.id,
        direction: m.direction,
        type: m.type,
        occurred_at: m.occurred_at,
        status: m.status,
        body: chatText(m.body, m.type),
        // Keep the existing renderer's media and interactive card structure in
        // the encrypted phone history. Older APKs still use the readable body.
        webBody: m.body,
        ...(m.reply_to ? { reply_to: m.reply_to } : {}),
        ...(m.type === 'call' && m.call ? { call: m.call } : {}),
        ...(attachment ? { attachment: attachment.name } : {}),
      };
    });
    return Response.json(
      {
        mobileScope: userId + ':' + org,
        contact: { wa_id: waId, name: page.contact.name || '+' + waId },
        rows,
        older: page.older,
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
