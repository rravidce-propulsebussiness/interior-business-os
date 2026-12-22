import { after } from 'next/server';
import { stopAndroidRing } from '@/lib/android-push';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import type { Json } from '@business-os/database';
import {
  getConnection,
  graphRequest,
  privateHeaders,
  validSameOrigin,
  whatsappContext,
} from '@/lib/whatsapp-cloud';
import { whatsappFailure } from '@/lib/whatsapp-meta-error';
import {
  whatsappIceConfigFromEnvironment,
  whatsappRelayConfigured,
} from '@/lib/whatsapp-turn';
import { metaCallingUpdatePayload } from '@/lib/whatsapp-calling-status';
import { eventForConnection } from '@/lib/whatsapp-calling-events';
import {
  canStartWhatsAppCall,
  type MetaCallPermission,
} from '@/lib/whatsapp-calling-permission';
import {
  disableSipPayload,
  isApprovedCallPermissionTemplate,
  sipCallingPayload,
  type CallPermissionTemplate,
} from '@/lib/whatsapp-calling-config';
import {
  callPreparationState,
  createCallPermissionRequestGuard,
  prepareWhatsAppCall,
} from '@/lib/whatsapp-calling-preflight';

export const dynamic = 'force-dynamic';

const uuid = z.string().uuid();
const waIdSchema = z.string().regex(/^[1-9][0-9]{7,14}$/);
const callIdSchema = z
  .string()
  .min(5)
  .max(256)
  // Meta call IDs are opaque and currently use a `wacid.` prefix followed by
  // standard Base64, including +, / and trailing = padding.
  .regex(/^[A-Za-z0-9._:+/=\-]+$/);
const sdpSchema = z.string().min(40).max(150000);
const templateNameSchema = z.string().regex(/^[a-z0-9_]{3,512}$/);
const templateLanguageSchema = z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/);
const callPermissionRequests = createCallPermissionRequestGuard();
const sipHostnameSchema = z
  .string()
  .min(4)
  .max(253)
  .regex(
    /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/,
  );
const sipParamsSchema = z
  .record(
    z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
    z.string().min(1).max(128),
  )
  .refine((value) => Object.keys(value).length <= 8);

const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enable'), connectionId: uuid }),
  z.object({ action: z.literal('publish'), connectionId: uuid }),
  z.object({ action: z.literal('hide'), connectionId: uuid }),
  z.object({
    action: z.literal('request_permission'),
    connectionId: uuid,
    waId: waIdSchema,
    templateName: templateNameSchema.optional(),
    templateLanguage: templateLanguageSchema.optional(),
  }),
  z.object({
    action: z.literal('prepare'),
    connectionId: uuid,
    waId: waIdSchema,
    templateName: templateNameSchema.optional(),
    templateLanguage: templateLanguageSchema.optional(),
  }),
  z.object({
    action: z.literal('create_permission_template'),
    connectionId: uuid,
    name: templateNameSchema,
    language: templateLanguageSchema,
    body: z.string().trim().min(10).max(1024),
  }),
  z.object({
    action: z.literal('connect'),
    connectionId: uuid,
    waId: waIdSchema,
    sdp: sdpSchema,
  }),
  z.object({
    action: z.literal('pre_accept'),
    connectionId: uuid,
    callId: callIdSchema,
    sdp: sdpSchema,
  }),
  z.object({
    action: z.literal('accept'),
    connectionId: uuid,
    callId: callIdSchema,
    sdp: sdpSchema,
  }),
  z.object({
    action: z.literal('reject'),
    connectionId: uuid,
    callId: callIdSchema,
  }),
  z.object({
    action: z.literal('terminate'),
    connectionId: uuid,
    callId: callIdSchema,
  }),
  z.object({
    action: z.literal('claim'),
    connectionId: uuid,
    callId: callIdSchema,
  }),
  z.object({
    action: z.literal('release'),
    connectionId: uuid,
    callId: callIdSchema,
  }),
  z.object({
    action: z.literal('heartbeat'),
    connectionId: uuid,
    status: z.enum(['available', 'busy', 'offline']),
  }),
  z.object({
    action: z.literal('disposition'),
    connectionId: uuid,
    callId: callIdSchema,
    disposition: z.string().trim().max(80),
    notes: z.string().max(2000),
  }),
  z.object({
    action: z.literal('configure_sip'),
    connectionId: uuid,
    hostname: sipHostnameSchema,
    port: z.number().int().min(1).max(65535),
    requestUriUserParams: sipParamsSchema.default({}),
  }),
  z.object({ action: z.literal('disable_sip'), connectionId: uuid }),
]);

async function permissionTemplates(connection: {
  waba_id: string;
  accessToken: string;
}) {
  const result = await graphRequest<{ data?: CallPermissionTemplate[] }>(
    `${connection.waba_id}/message_templates?fields=id,name,status,category,language,components&limit=100`,
    connection.accessToken,
  );
  return (result.data ?? []).filter(isApprovedCallPermissionTemplate);
}

async function contactOptedOut(
  organizationId: string,
  connectionId: string,
  waId: string,
) {
  const { data, error } = await createOwnerProvisioningDatabase()
    .from('whatsapp_contacts')
    .select('opted_out_at')
    .eq('organization_id', organizationId)
    .eq('connection_id', connectionId)
    .eq('wa_id', waId)
    .maybeSingle();
  if (error) throw new Error('WHATSAPP_CONTACT_PERMISSION_CHECK_FAILED');
  return Boolean(data?.opted_out_at);
}

function optedOutResponse() {
  return Response.json(
    {
      message:
        'This contact opted out. Do not request calls or start new calls until the customer opts back in.',
    },
    { status: 409, headers: privateHeaders },
  );
}

async function recentCallEvents(
  organizationId: string,
  connection: { id: string; waba_id: string; phone_number_id: string },
  minutes: number,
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
  return ((data ?? []) as Array<{ payload: unknown }>).flatMap((row) =>
    eventForConnection(row.payload, connection.phone_number_id, connection.id),
  );
}

async function persistCallEvent(
  organizationId: string,
  connectionId: string,
  call: Record<string, unknown>,
) {
  const persisted = await createOwnerProvisioningDatabase().rpc(
    'whatsapp_call_event_ingest',
    {
      p_organization_id: organizationId,
      p_connection_id: connectionId,
      p_call: call as Json,
      p_signaling: 'graph',
    },
  );
  if (persisted.error) throw new Error('WHATSAPP_CALL_EVENT_INGEST_FAILED');
  return persisted.data;
}

async function terminateMetaCall(
  connection: { phone_number_id: string; accessToken: string },
  callId: string,
) {
  await graphRequest(
    `${connection.phone_number_id}/calls`,
    connection.accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        action: 'terminate',
        call_id: callId,
      }),
    },
  );
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = uuid.safeParse(url.searchParams.get('connectionId'));
    if (!parsed.success)
      return Response.json(
        { message: 'Select a WhatsApp number.' },
        { status: 400, headers: privateHeaders },
      );
    const { organizationId, userId, client, access } = await whatsappContext(
      url.searchParams.get('action') === 'sip_credentials'
        ? 'accounts'
        : 'automation.manage',
      parsed.data,
    );
    const mobileScope = userId + ':' + organizationId;
    const expected = request.headers.get('x-workspace-scope');
    if (expected !== null && expected !== mobileScope)
      return Response.json(
        { message: 'Sign in to the original workspace to answer this call.' },
        { status: 403, headers: privateHeaders },
      );
    const connection = await getConnection(organizationId, parsed.data);
    const action = url.searchParams.get('action') ?? 'settings';
    if (action === 'ice') {
      // Cloudflare TURN (preferred), coturn shared secret, or STUN only.
      const incoming = callIdSchema.safeParse(url.searchParams.get('incoming'));
      if (incoming.success && expected === mobileScope) {
        // Fetch routes and only this offer concurrently, under the same authorization.
        // No claim or signaling until Android validates the offer and the user answers.
        const [config, events] = await Promise.all([
          whatsappIceConfigFromEnvironment(process.env),
          recentCallEvents(organizationId, connection, 3),
        ]);
        return Response.json(
          {
            ...config,
            mobileScope,
            incomingEvents: events.filter(
              (event) => event.id === incoming.data,
            ),
          },
          { headers: privateHeaders },
        );
      }
      const config = await whatsappIceConfigFromEnvironment(process.env);
      return Response.json(
        { ...config, mobileScope },
        { headers: privateHeaders },
      );
    }
    if (action === 'events') {
      // Only a recent window is returned; ICE/SDP must never be cached in a browser/CDN.
      const events = await recentCallEvents(organizationId, connection, 3);
      return Response.json(
        { events: events.slice(0, 50), mobileScope },
        { headers: privateHeaders },
      );
    }
    if (action === 'history') {
      const history = await client.rpc('whatsapp_call_history', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_limit: 100,
      });
      if (history.error) throw new Error('WHATSAPP_CALL_HISTORY_FAILED');
      return Response.json(history.data ?? { rows: [] }, {
        headers: privateHeaders,
      });
    }
    if (action === 'queue') {
      const queue = await client.rpc('whatsapp_call_queue', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
      });
      if (queue.error) throw new Error('WHATSAPP_CALL_QUEUE_FAILED');
      return Response.json(queue.data ?? { calls: [], agents: [] }, {
        headers: privateHeaders,
      });
    }
    if (action === 'permission_templates') {
      return Response.json(
        { templates: await permissionTemplates(connection) },
        { headers: privateHeaders },
      );
    }
    if (action === 'sip_credentials') {
      const result = await graphRequest<{ calling?: Record<string, unknown> }>(
        `${connection.phone_number_id}/settings?include_sip_credentials=true`,
        connection.accessToken,
      );
      return Response.json(
        { sip: result.calling?.sip ?? null },
        { headers: privateHeaders },
      );
    }
    if (action === 'permissions') {
      const user = waIdSchema.safeParse(url.searchParams.get('waId'));
      if (!user.success)
        return Response.json(
          { message: 'Select a valid WhatsApp contact.' },
          { status: 400, headers: privateHeaders },
        );
      if (await contactOptedOut(organizationId, connection.id, user.data))
        return optedOutResponse();
      const result = await graphRequest<MetaCallPermission>(
        `${connection.phone_number_id}/call_permissions?user_wa_id=${encodeURIComponent(user.data)}`,
        connection.accessToken,
      );
      return Response.json(
        {
          ...callPreparationState(result),
          permission: {
            permission: result.permission ?? null,
            actions: (Array.isArray(result.actions) ? result.actions : []).map(
              (action) => ({
                action_name: action?.action_name,
                can_perform_action: action?.can_perform_action === true,
              }),
            ),
          },
        },
        { headers: privateHeaders },
      );
    }
    if (action !== 'settings')
      return Response.json(
        { message: 'Unknown calling operation.' },
        { status: 400, headers: privateHeaders },
      );
    const result = await graphRequest<{ calling?: Record<string, unknown> }>(
      `${connection.phone_number_id}/settings?fields=calling`,
      connection.accessToken,
    );
    const calling = result.calling ?? null;
    return Response.json(
      {
        calling: calling
          ? {
              status: calling.status ?? 'UNKNOWN',
              call_icon_visibility: calling.call_icon_visibility ?? 'UNKNOWN',
              callback_permission_status:
                calling.callback_permission_status ?? 'UNKNOWN',
              call_permission_mode: calling.call_permission_mode ?? 'UNKNOWN',
              sip: access.manager
                ? (calling.sip ?? null)
                : {
                    status: (calling.sip as { status?: string } | null)?.status,
                  },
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

export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request))
      return Response.json(
        { message: 'Request origin was not accepted.' },
        { status: 403, headers: privateHeaders },
      );
    if (Number(request.headers.get('content-length') ?? 0) > 165000)
      return Response.json(
        { message: 'Call request is too large.' },
        { status: 413, headers: privateHeaders },
      );
    const parsed = postSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return Response.json(
        { message: 'Invalid WhatsApp calling request.' },
        { status: 400, headers: privateHeaders },
      );
    const data = parsed.data;
    const { organizationId, userId, client } = await whatsappContext(
      [
        'enable',
        'publish',
        'hide',
        'configure_sip',
        'disable_sip',
        'create_permission_template',
      ].includes(data.action)
        ? 'accounts'
        : 'automation.manage',
      data.connectionId,
    );
    const mobileScope = userId + ':' + organizationId;
    const expected = request.headers.get('x-workspace-scope');
    if (expected !== null && expected !== mobileScope)
      return Response.json(
        { message: 'Sign in to the original workspace to answer this call.' },
        { status: 403, headers: privateHeaders },
      );
    const connection = await getConnection(organizationId, data.connectionId);

    if (['enable', 'publish', 'hide'].includes(data.action)) {
      // Only explicit authenticated management actions can mutate calling.
      // Initial activation is private: do not advertise a customer call button
      // until WebRTC relay and the live webhook/agent workflow are ready.
      if (data.action === 'publish') {
        if (!whatsappRelayConfigured(process.env)) {
          return Response.json(
            {
              message:
                'Configure a TURN relay before showing the WhatsApp call button to customers.',
            },
            { status: 409, headers: privateHeaders },
          );
        }
      }
      await graphRequest(
        `${connection.phone_number_id}/settings`,
        connection.accessToken,
        {
          method: 'POST',
          body: JSON.stringify(
            metaCallingUpdatePayload(
              data.action === 'publish'
                ? 'publish'
                : data.action === 'hide'
                  ? 'hide'
                  : 'enable',
            ),
          ),
        },
      );
      return Response.json(
        { success: true, requested: data.action },
        { headers: privateHeaders },
      );
    }

    if (data.action === 'configure_sip') {
      await graphRequest(
        `${connection.phone_number_id}/settings`,
        connection.accessToken,
        {
          method: 'POST',
          body: JSON.stringify(
            sipCallingPayload({
              hostname: data.hostname,
              port: data.port,
              requestUriUserParams: data.requestUriUserParams,
            }),
          ),
        },
      );
      return Response.json(
        {
          success: true,
          message:
            'SIP signaling enabled. Browser Graph calling is now disabled for this number.',
        },
        { headers: privateHeaders },
      );
    }

    if (data.action === 'disable_sip') {
      await graphRequest(
        `${connection.phone_number_id}/settings`,
        connection.accessToken,
        {
          method: 'POST',
          body: JSON.stringify(disableSipPayload()),
        },
      );
      return Response.json(
        { success: true, message: 'SIP signaling disabled.' },
        { headers: privateHeaders },
      );
    }

    if (data.action === 'create_permission_template') {
      if (/\{\{[^}]+\}\}/.test(data.body))
        return Response.json(
          {
            message:
              'Call permission templates created here must use fixed text without variables.',
          },
          { status: 400, headers: privateHeaders },
        );
      const result = await graphRequest<{
        id?: string;
        status?: string;
        category?: string;
      }>(`${connection.waba_id}/message_templates`, connection.accessToken, {
        method: 'POST',
        body: JSON.stringify({
          name: data.name,
          language: data.language,
          category: 'MARKETING',
          allow_category_change: true,
          components: [
            { type: 'BODY', text: data.body },
            { type: 'CALL_PERMISSION_REQUEST' },
          ],
        }),
      });
      return Response.json(
        {
          created: true,
          id: result.id ?? null,
          status: result.status ?? 'PENDING',
        },
        { status: 201, headers: privateHeaders },
      );
    }

    if (data.action === 'heartbeat') {
      const heartbeat = await client.rpc('whatsapp_call_agent_heartbeat', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_status: data.status,
      });
      if (heartbeat.error) throw new Error('WHATSAPP_CALL_HEARTBEAT_FAILED');
      return Response.json({ success: true }, { headers: privateHeaders });
    }

    if (data.action === 'claim') {
      const claim = await client.rpc('whatsapp_call_claim', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_provider_call_id: data.callId,
      });
      if (claim.error) throw new Error('WHATSAPP_CALL_CLAIM_FAILED');
      const result = claim.data as {
        claimed?: boolean;
        assignedName?: string;
      } | null;
      if (!result?.claimed)
        return Response.json(
          {
            message: result?.assignedName
              ? `${result.assignedName} already claimed this call.`
              : 'This call is no longer available.',
          },
          { status: 409, headers: privateHeaders },
        );
      return Response.json(
        { claimed: true, mobileScope },
        { headers: privateHeaders },
      );
    }

    if (data.action === 'release') {
      const released = await client.rpc('whatsapp_call_release', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_provider_call_id: data.callId,
      });
      if (released.error) throw new Error('WHATSAPP_CALL_RELEASE_FAILED');
      return Response.json(
        { released: released.data === true },
        { headers: privateHeaders },
      );
    }

    if (data.action === 'disposition') {
      const saved = await client.rpc('whatsapp_call_disposition', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_provider_call_id: data.callId,
        p_disposition: data.disposition,
        p_notes: data.notes,
      });
      if (saved.error) throw new Error('WHATSAPP_CALL_NOTES_FAILED');
      return Response.json({ saved: true }, { headers: privateHeaders });
    }

    if (
      data.action === 'prepare' ||
      data.action === 'request_permission' ||
      data.action === 'connect'
    ) {
      if (await contactOptedOut(organizationId, connection.id, data.waId))
        return optedOutResponse();
    }

    if (data.action === 'prepare' || data.action === 'request_permission') {
      // An explicit selection wins. A configured pair is used only when the
      // caller did not select a template; it must still be approved by Meta.
      const explicitTemplate = Boolean(
        data.templateName || data.templateLanguage,
      );
      const name = explicitTemplate
        ? data.templateName
        : process.env.WHATSAPP_CALL_PERMISSION_TEMPLATE_NAME?.trim();
      const language = explicitTemplate
        ? data.templateLanguage
        : process.env.WHATSAPP_CALL_PERMISSION_TEMPLATE_LANGUAGE?.trim();
      const result = await prepareWhatsAppCall(
        {
          waId: data.waId,
          ...(name || language
            ? {
                preferredTemplate: {
                  ...(name ? { name } : {}),
                  ...(language ? { language } : {}),
                },
              }
            : {}),
        },
        {
          readPermission: () =>
            graphRequest<MetaCallPermission>(
              `${connection.phone_number_id}/call_permissions?user_wa_id=${encodeURIComponent(data.waId)}`,
              connection.accessToken,
            ),
          windowOpen: async () => {
            const allowed = await client.rpc('whatsapp_window_open', {
              p_organization_id: organizationId,
              p_connection_id: connection.id,
              p_wa_id: data.waId,
            });
            if (allowed.error)
              throw new Error('WHATSAPP_CALL_PERMISSION_WINDOW_FAILED');
            return allowed.data === true;
          },
          templates: () => permissionTemplates(connection),
          once: (work) =>
            callPermissionRequests(
              `${organizationId}:${connection.id}:${data.waId}`,
              work,
            ),
          send: async (message, template) => {
            const sent = await graphRequest<{
              messages?: Array<{ id?: string }>;
            }>(
              `${connection.phone_number_id}/messages`,
              connection.accessToken,
              {
                method: 'POST',
                body: JSON.stringify(message),
              },
            );
            const messageId = sent.messages?.[0]?.id;
            if (!messageId) throw new Error('META_MESSAGE_ID_MISSING');
            const body =
              message.type === 'interactive'
                ? 'May our team call you on WhatsApp to discuss your enquiry?'
                : (template?.components?.find(
                    (component) => component.type?.toUpperCase() === 'BODY',
                  )?.text ??
                  `Call permission template: ${template?.name ?? ''}`);
            const logged = await createOwnerProvisioningDatabase().rpc(
              'whatsapp_message_log_outbound',
              {
                p_organization_id: organizationId,
                p_connection_id: connection.id,
                p_to: data.waId,
                p_provider_id: messageId,
                p_body: body,
                p_type: message.type,
              },
            );
            return { messageId, logged: !logged.error };
          },
        },
      );
      return Response.json(result, {
        headers: privateHeaders,
        // Older clients interpret every 2xx as a newly sent request.
        status:
          data.action === 'request_permission' &&
          result.state !== 'permission_requested'
            ? 409
            : 200,
      });
    }

    if (data.action === 'connect') {
      const permission = await graphRequest<MetaCallPermission>(
        `${connection.phone_number_id}/call_permissions?user_wa_id=${encodeURIComponent(data.waId!)}`,
        connection.accessToken,
      );
      // Always recheck immediately before dialing. A quality-based Meta
      // default may be callable without representing explicit user consent.
      if (!canStartWhatsAppCall(permission)) {
        return Response.json(
          {
            message:
              'Meta is not allowing this WhatsApp call. Check calling permission and limits, then try again.',
          },
          { status: 409, headers: privateHeaders },
        );
      }
      const result = await graphRequest<{ calls?: Array<{ id?: string }> }>(
        `${connection.phone_number_id}/calls`,
        connection.accessToken,
        {
          method: 'POST',
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: data.waId,
            action: 'connect',
            session: { sdp_type: 'offer', sdp: data.sdp },
          }),
        },
      );
      const callId = result.calls?.[0]?.id;
      if (!callId) throw new Error('WHATSAPP_CALL_ID_MISSING');
      const payload = {
        kind: 'outbound_call',
        connection_id: connection.id,
        call_id: callId,
        to: data.waId,
        timestamp: Math.floor(Date.now() / 1000),
      };
      const saved = await createOwnerProvisioningDatabase()
        .from('whatsapp_webhook_events')
        .upsert(
          {
            organization_id: organizationId,
            waba_id: connection.waba_id,
            idempotency_key: createHash('sha256')
              .update(JSON.stringify({ organizationId, payload }))
              .digest('hex'),
            payload: payload as Json,
          },
          { onConflict: 'idempotency_key', ignoreDuplicates: true },
        );
      const tracked = saved.error
        ? null
        : await createOwnerProvisioningDatabase().rpc(
            'whatsapp_call_event_ingest',
            {
              p_organization_id: organizationId,
              p_connection_id: connection.id,
              p_call: {
                id: callId,
                event: 'dialing',
                direction: 'BUSINESS_INITIATED',
                from: connection.phone_number_id,
                to: data.waId,
                timestamp: Math.floor(Date.now() / 1000),
              } as Json,
              p_signaling: 'graph',
            },
          );
      const claim = tracked?.error
        ? null
        : await client.rpc('whatsapp_call_claim', {
            p_organization_id: organizationId,
            p_connection_id: connection.id,
            p_provider_call_id: callId,
          });
      const claimResult = claim?.data as { claimed?: boolean } | null;
      if (
        saved.error ||
        !tracked ||
        tracked.error ||
        claim?.error ||
        !claimResult?.claimed
      ) {
        // A call was already placed at Meta. Compensate immediately if we
        // cannot associate it with this tenant for secure future hang-up.
        try {
          await terminateMetaCall(connection, callId);
        } catch {
          // The next call webhook still permits recovery once received.
        }
        throw new Error('WHATSAPP_CALL_TRACKING_FAILED');
      }
      return Response.json(
        { success: true, callId },
        { headers: privateHeaders },
      );
    }

    if (
      data.action !== 'pre_accept' &&
      data.action !== 'accept' &&
      data.action !== 'reject' &&
      data.action !== 'terminate'
    )
      return Response.json(
        { message: 'Unknown calling operation.' },
        { status: 400, headers: privateHeaders },
      );

    // A valid incoming offer is at most 90s old. Avoid scanning two hours
    // of unrelated messages for both phases of a live answer.
    const events = await recentCallEvents(
      organizationId,
      connection,
      data.action === 'pre_accept' || data.action === 'accept' ? 3 : 120,
    );
    const callEvents = events.filter((event) => event.id === data.callId);
    if (callEvents.length === 0)
      return Response.json(
        { message: 'This call does not belong to this business number.' },
        { status: 404, headers: privateHeaders },
      );
    if (callEvents.some((event) => event.event === 'terminate')) {
      return Response.json(
        { message: 'This WhatsApp call has already ended.' },
        { status: 409, headers: privateHeaders },
      );
    }
    const inboundConnect = callEvents.find(
      (event) =>
        event.direction === 'USER_INITIATED' &&
        event.event === 'connect' &&
        event.session?.sdp_type === 'offer',
    );
    if (
      (data.action === 'pre_accept' ||
        data.action === 'accept' ||
        data.action === 'reject') &&
      (!inboundConnect ||
        !Number.isFinite(inboundConnect.timestamp) ||
        Date.now() - inboundConnect.timestamp * 1000 > 90_000 ||
        inboundConnect.timestamp * 1000 - Date.now() > 10_000)
    ) {
      return Response.json(
        { message: 'This incoming call is no longer answerable.' },
        { status: 409, headers: privateHeaders },
      );
    }
    if (['pre_accept', 'accept', 'reject', 'terminate'].includes(data.action)) {
      const claim = await client.rpc('whatsapp_call_claim', {
        p_organization_id: organizationId,
        p_connection_id: connection.id,
        p_provider_call_id: data.callId,
      });
      if (claim.error) throw new Error('WHATSAPP_CALL_CLAIM_FAILED');
      const claimResult = claim.data as {
        claimed?: boolean;
        assignedName?: string;
      } | null;
      if (!claimResult?.claimed) {
        return Response.json(
          {
            message: claimResult?.assignedName
              ? `${claimResult.assignedName} is handling this call.`
              : 'This call is no longer available.',
          },
          { status: 409, headers: privateHeaders },
        );
      }
    }
    await graphRequest(
      `${connection.phone_number_id}/calls`,
      connection.accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          action: data.action,
          call_id: data.callId,
          ...(data.action === 'pre_accept' || data.action === 'accept'
            ? { session: { sdp_type: 'answer', sdp: data.sdp } }
            : {}),
        }),
      },
    );
    if (
      data.action === 'accept' ||
      data.action === 'reject' ||
      data.action === 'terminate'
    ) {
      const id = data.callId;
      after(async () => {
        await stopAndroidRing(organizationId, connection.id, id).catch(() =>
          console.warn('whatsapp.stop_push_failed'),
        );
      });
    }
    const source = inboundConnect ?? callEvents[0];
    await persistCallEvent(organizationId, connection.id, {
      id: data.callId,
      event: data.action,
      direction: source?.direction ?? 'BUSINESS_INITIATED',
      from: source?.from ?? connection.phone_number_id,
      to: source?.to ?? '',
      timestamp: Math.floor(Date.now() / 1000),
    });
    return Response.json(
      { success: true, mobileScope },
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
