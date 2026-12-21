import { z } from 'zod';
import {
  APK_CAPTION_LIMIT,
  APK_TOKEN,
  apkCardBody,
  apkDownloadPath,
  apkSize,
} from '../../../../lib/whatsapp-apk';
import { readyApk } from '../apk/storage';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import {
  getConnection,
  graphRequest,
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';
import {
  buttonsSchema,
  contactCardSchema,
  digitsOnly,
  locationSchema,
  richMessagePayload,
} from '@/lib/whatsapp-rich-messages';

export const dynamic = 'force-dynamic';

// Resolve a local row ID on the server. Never accept a raw provider ID
// from a phone, and never turn an invalid quote into an ordinary send.
async function resolveQuote(
  org: string,
  line: string,
  recipient: string,
  id?: string,
) {
  if (!id) return {};
  const admin = createOwnerProvisioningDatabase();
  const contact = await admin
    .from('whatsapp_contacts')
    .select('id')
    .eq('organization_id', org)
    .eq('connection_id', line)
    .eq('wa_id', digitsOnly(recipient))
    .maybeSingle();
  if (contact.error || !contact.data) return null;
  const parent = await admin
    .from('whatsapp_messages')
    .select('provider_message_id,status')
    .eq('organization_id', org)
    .eq('connection_id', line)
    .eq('contact_id', contact.data.id)
    .eq('id', id)
    .maybeSingle();
  if (
    parent.error ||
    !parent.data?.provider_message_id ||
    parent.data.status === 'failed'
  )
    return null;
  return { context: { message_id: parent.data.provider_message_id } };
}
function quoteUnavailable() {
  return Response.json(
    {
      message:
        'This message is unavailable in this chat. Choose another message to reply to.',
    },
    { status: 409, headers: privateHeaders },
  );
}
type MessageLog = {
  p_organization_id: string;
  p_connection_id: string;
  p_to: string;
  p_provider_id: string;
  p_type: string;
  p_body: string;
};
function logSent(id: string | undefined, entry: MessageLog) {
  const admin = createOwnerProvisioningDatabase();
  return id
    ? admin.rpc('whatsapp_log_quoted_reply', { ...entry, p_parent_id: id })
    : admin.rpc('whatsapp_message_log_outbound', entry);
}

const mediaSchema = z
  .object({
    connectionId: z.string().uuid().optional(),
    messageType: z.literal('media'),
    replyToId: z.uuid().optional(),
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    mediaId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),
    mediaType: z.enum(['image', 'video', 'audio', 'document']),
    caption: z.string().trim().max(1000).default(''),
    filename: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
const templateSchema = z
  .object({
    connectionId: z.string().uuid().optional(),
    messageType: z.literal('template'),
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    templateName: z.string().regex(/^[a-z0-9_]{3,512}$/),
    language: z.string().regex(/^[a-z]{2}_[A-Z]{2}$/),
    parameters: z.array(z.string().max(1024)).max(20).default([]),
    recipientHasOptedIn: z.literal(true),
  })
  .strict();
const apkSchema = z
  .object({
    connectionId: z.uuid(),
    messageType: z.literal('apk'),
    replyToId: z.uuid().optional(),
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    upload: z.string().regex(APK_TOKEN),
    caption: z.string().trim().max(APK_CAPTION_LIMIT).default(''),
  })
  .strict();
const textSchema = z
  .object({
    connectionId: z.string().uuid().optional(),
    messageType: z.literal('text'),
    replyToId: z.uuid().optional(),
    to: z.string().regex(/^\+[1-9]\d{7,14}$/),
    body: z.string().trim().min(1).max(4096),
  })
  .strict();

export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request))
      return Response.json(
        { message: 'Request origin was not accepted.' },
        { status: 403, headers: privateHeaders },
      );
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > 12000)
      return Response.json(
        { message: 'Request is too large.' },
        { status: 413, headers: privateHeaders },
      );
    const raw = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (
      raw &&
      ['location', 'contacts', 'buttons'].includes(String(raw.messageType))
    ) {
      // Location pin, contact card or quick question with tap buttons.
      const rich = (
        raw.messageType === 'location'
          ? locationSchema
          : raw.messageType === 'contacts'
            ? contactCardSchema
            : buttonsSchema
      )
        .extend({ replyToId: z.uuid().optional() })
        .safeParse(raw);
      if (!rich.success)
        return Response.json(
          { message: 'Check the details and try again.' },
          { status: 400, headers: privateHeaders },
        );
      const { organizationId, client } = await whatsappContext(
        'automation.manage',
        rich.data.connectionId ?? null,
      );
      const connection = await getConnection(
        organizationId,
        rich.data.connectionId,
      );
      const allowed = await client.rpc('whatsapp_window_open', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_wa_id: digitsOnly(rich.data.to),
      });
      if (allowed.error || !allowed.data)
        return Response.json(
          {
            message:
              'You can send this only within 24 hours of the customer’s last message.',
          },
          { status: 400, headers: privateHeaders },
        );
      const quote = await resolveQuote(
        organizationId,
        connection.id,
        rich.data.to,
        rich.data.replyToId,
      );
      if (!quote) return quoteUnavailable();
      const built = richMessagePayload(rich.data);
      const result = await graphRequest<{
        messages?: Array<{ id?: string }>;
      }>(`${connection.phone_number_id}/messages`, connection.accessToken, {
        method: 'POST',
        body: JSON.stringify({ ...built.payload, ...quote }),
      });
      const messageId = result.messages?.[0]?.id;
      if (!messageId) throw new Error('META_MESSAGE_ID_MISSING');
      const logged = await logSent(rich.data.replyToId, {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_to: digitsOnly(rich.data.to),
        p_provider_id: messageId,
        p_body: built.logBody,
        p_type: built.logType,
      });
      return Response.json(
        { sent: true, messageId, logged: !logged.error },
        { status: 202, headers: privateHeaders },
      );
    }
    const parsed = (
      raw?.messageType === 'apk'
        ? apkSchema
        : raw?.messageType === 'text'
          ? textSchema
          : raw?.messageType === 'media'
            ? mediaSchema
            : templateSchema
    ).safeParse({ ...raw, messageType: raw?.messageType ?? 'template' });
    if (!parsed.success)
      return Response.json(
        {
          message:
            raw?.messageType === 'apk'
              ? 'Check the APK upload and caption.'
              : 'Enter a valid recipient and approved template.',
        },
        { status: 400, headers: privateHeaders },
      );
    const { organizationId, client, userId } = await whatsappContext(
      'automation.manage',
      parsed.data.connectionId ?? null,
    );
    const expected = request.headers.get('X-Workspace-Scope');
    if (expected !== null && expected !== userId + ':' + organizationId)
      return Response.json({}, { status: 403, headers: privateHeaders });
    const connection = await getConnection(
      organizationId,
      parsed.data.connectionId,
    );
    const target =
      parsed.data.messageType === 'template'
        ? undefined
        : parsed.data.replyToId;
    const quote = await resolveQuote(
      organizationId,
      connection.id,
      parsed.data.to,
      target,
    );
    if (!quote) return quoteUnavailable();
    if (
      parsed.data.messageType === 'text' ||
      parsed.data.messageType === 'apk'
    ) {
      const allowed = await client.rpc('whatsapp_window_open', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_wa_id: parsed.data.to.replace(/^\+/, ''),
      });
      if (allowed.error || !allowed.data)
        return Response.json(
          {
            message:
              'Free-form replies are available only within 24 hours of the contact’s latest message.',
          },
          { status: 400, headers: privateHeaders },
        );
      let logBody: string;
      let message;
      if (parsed.data.messageType === 'apk') {
        const { upload, to, caption } = parsed.data;
        const info = await readyApk(
          upload,
          userId,
          organizationId,
          connection.id,
          to,
        );
        if (!info)
          return Response.json(
            {
              message:
                'This APK has expired or belongs to another chat. Attach it again.',
            },
            { status: 409, headers: privateHeaders },
          );
        // validSameOrigin has verified the public browser origin. Never accept
        // an arbitrary URL, display label or filename from a client.
        const origin = new URL(request.headers.get('origin')!).origin;
        const url = new URL(apkDownloadPath(upload), origin).href;
        message = {
          type: 'interactive',
          interactive: {
            type: 'cta_url',
            body: {
              text: [info.name + ' · ' + apkSize(info.size), caption]
                .filter(Boolean)
                .join('\n'),
            },
            footer: { text: 'Download within 24 hours' },
            action: {
              name: 'cta_url',
              parameters: { display_text: 'Download APK', url },
            },
          },
        };
        logBody = apkCardBody({ ...info, caption, upload });
      } else {
        message = {
          type: 'text',
          text: { preview_url: false, body: parsed.data.body },
        };
        logBody = parsed.data.body;
      }
      const result = await graphRequest<{
        messages?: Array<{ id?: string; message_status?: string }>;
      }>(`${connection.phone_number_id}/messages`, connection.accessToken, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...quote,
          to: parsed.data.to.replace(/^\+/, ''),
          ...message,
        }),
      });
      const messageId = result.messages?.[0]?.id;
      if (!messageId) throw new Error('META_MESSAGE_ID_MISSING');
      const logged = await logSent(target, {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_to: parsed.data.to.replace(/^\+/, ''),
        p_provider_id: messageId,
        p_body: logBody,
        p_type: message.type,
      });
      return Response.json(
        { sent: true, messageId, logged: !logged.error },
        { status: 202, headers: privateHeaders },
      );
    }
    if (parsed.data.messageType === 'media') {
      const mediaRequest = parsed.data as z.infer<typeof mediaSchema>;
      const allowed = await client.rpc('whatsapp_window_open', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_wa_id: mediaRequest.to.replace(/^\+/, ''),
      });
      if (allowed.error || !allowed.data)
        return Response.json(
          {
            message:
              'Attachments can be sent only within 24 hours of the contact’s latest message.',
          },
          { status: 400, headers: privateHeaders },
        );
      if (mediaRequest.mediaType === 'audio' && mediaRequest.caption)
        return Response.json(
          {
            message:
              'Send audio without a caption, or send the text separately.',
          },
          { status: 400, headers: privateHeaders },
        );
      const attachment = {
        id: mediaRequest.mediaId,
        ...(mediaRequest.caption ? { caption: mediaRequest.caption } : {}),
        ...(mediaRequest.mediaType === 'document'
          ? { filename: mediaRequest.filename ?? 'attachment' }
          : {}),
      };
      const result = await graphRequest<{
        messages?: Array<{ id?: string; message_status?: string }>;
      }>(`${connection.phone_number_id}/messages`, connection.accessToken, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...quote,
          to: mediaRequest.to.replace(/^\+/, ''),
          type: mediaRequest.mediaType,
          [mediaRequest.mediaType]: attachment,
        }),
      });
      const messageId = result.messages?.[0]?.id;
      if (!messageId) throw new Error('META_MESSAGE_ID_MISSING');
      const logged = await logSent(target, {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_to: mediaRequest.to.replace(/^\+/, ''),
        p_provider_id: messageId,
        // Documents keep their file name so the chat shows a proper card.
        p_body: `[[WA_MEDIA:${mediaRequest.mediaId}:${mediaRequest.mediaType}]]${
          mediaRequest.caption ||
          (mediaRequest.mediaType === 'document' && mediaRequest.filename)
            ? `\n${mediaRequest.caption || mediaRequest.filename}`
            : ''
        }`,
        p_type: mediaRequest.mediaType,
      });
      return Response.json(
        { sent: true, messageId, logged: !logged.error },
        { status: 202, headers: privateHeaders },
      );
    }
    const templateRequest = parsed.data as z.infer<typeof templateSchema>;
    const optedOut = await client.rpc('whatsapp_contact_opted_out', {
      p_organization_id: organizationId,
      p_connection_id: connection.id,
      p_wa_id: templateRequest.to.replace(/^\+/, ''),
    });
    if (optedOut.error || optedOut.data)
      return Response.json(
        {
          message:
            'This contact has opted out. Send only after they message START to this business number.',
        },
        { status: 400, headers: privateHeaders },
      );
    const templateOptIn = await client.rpc(
      'whatsapp_contact_template_opted_in',
      {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_wa_id: templateRequest.to.replace(/^\+/, ''),
      },
    );
    if (templateOptIn.error || !templateOptIn.data)
      return Response.json(
        {
          message:
            'Add this contact and record their WhatsApp opt-in before sending a template.',
        },
        { status: 400, headers: privateHeaders },
      );
    const templates = await graphRequest<{
      data?: Array<{
        name: string;
        language: string;
        status: string;
        components?: Array<{ type: string; text?: string }>;
      }>;
    }>(
      `${connection.waba_id}/message_templates?fields=name,language,status,components&limit=100`,
      connection.accessToken,
    );
    const approved = templates.data?.some(
      (template) =>
        template.name === templateRequest.templateName &&
        template.language === templateRequest.language &&
        template.status === 'APPROVED',
    );
    if (!approved)
      return Response.json(
        { message: 'Only Meta-approved templates can be sent.' },
        { status: 400, headers: privateHeaders },
      );
    const approvedTemplate = templates.data?.find(
      (template) =>
        template.name === templateRequest.templateName &&
        template.language === templateRequest.language &&
        template.status === 'APPROVED',
    );
    const bodyText = approvedTemplate?.components?.find(
      (component) => component.type === 'BODY',
    )?.text;
    const requiredParameters = bodyText
      ? Math.max(
          0,
          ...[...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((match) =>
            Number(match[1]),
          ),
        )
      : 0;
    if (templateRequest.parameters.length !== requiredParameters)
      return Response.json(
        {
          message: `This template needs ${requiredParameters} value${requiredParameters === 1 ? '' : 's'}, one for each placeholder.`,
        },
        { status: 400, headers: privateHeaders },
      );
    const result = await graphRequest<{
      messages?: Array<{ id?: string; message_status?: string }>;
    }>(`${connection.phone_number_id}/messages`, connection.accessToken, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: templateRequest.to.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: templateRequest.templateName,
          language: { code: templateRequest.language },
          ...(templateRequest.parameters.length
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: templateRequest.parameters.map((text) => ({
                      type: 'text',
                      text,
                    })),
                  },
                ],
              }
            : {}),
        },
      }),
    });
    const messageId = result.messages?.[0]?.id;
    if (!messageId) throw new Error('META_MESSAGE_ID_MISSING');
    const logged = await createOwnerProvisioningDatabase().rpc(
      'whatsapp_message_log_outbound',
      {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_to: templateRequest.to.replace(/^\+/, ''),
        p_provider_id: messageId,
        p_body: `Template · ${templateRequest.templateName}`,
        p_type: 'template',
      },
    );
    return Response.json(
      {
        sent: true,
        messageId,
        logged: !logged.error,
        status: result.messages?.[0]?.message_status ?? 'accepted',
      },
      { status: 202, headers: privateHeaders },
    );
  } catch (error) {
    const failure = whatsappFailure(error);
    return Response.json(failure.body, {
      status: failure.status,
      headers: privateHeaders,
    });
  }
}
