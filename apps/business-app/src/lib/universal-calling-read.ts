import 'server-only';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  UNIVERSAL_CALLING_MAX_EVENTS,
  UNIVERSAL_CALLING_RESPONSE_MAX_BYTES,
  UNIVERSAL_CALLING_WINDOW_SECONDS,
  universalCallingQuerySchema,
  universalCallingLinesQuerySchema,
  universalCallingLinesResponseSchema,
  type UniversalCallingLinesQuery,
  universalCallingResponseSchema,
  type UniversalCallingQuery,
} from '@business-os/core/universal-calling-read';
import {
  incomingWhatsAppCall,
  recentWhatsAppCallEvents,
} from './whatsapp-calling-read';
import { whatsappAccessForClient } from './whatsapp-access';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
  universalStagingOrganizations,
} from './universal-request';

const providerId = z.string().regex(/^[0-9]{5,64}$/);
const lineSchema = z
  .object({
    organizationId: z.uuid(),
    connectionId: z.uuid(),
    wabaId: providerId,
    phoneNumberId: providerId,
  })
  .strict();
const linesSchema = z.array(lineSchema).min(1).max(50);
type ReviewedLine = z.infer<typeof lineSchema>;
const connectionSchema = z
  .object({
    id: z.uuid(),
    organization_id: z.uuid(),
    waba_id: providerId,
    phone_number_id: providerId,
    status: z.literal('connected'),
  })
  .strict();

function reviewedLines(): ReviewedLine[] {
  requireUniversalStaging();
  if (process.env.BUSINESS_OS_UNIVERSAL_STAGING_CALLING_ENABLED !== 'true')
    throw new DomainError('INTERNAL_ERROR');
  let raw: unknown;
  try {
    raw = JSON.parse(
      process.env.BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_LINES ?? '',
    );
  } catch {
    throw new DomainError('INTERNAL_ERROR');
  }
  const parsed = linesSchema.safeParse(raw);
  const organizations = universalStagingOrganizations();
  if (
    !parsed.success ||
    parsed.data.some((line) => !organizations.includes(line.organizationId)) ||
    new Set(parsed.data.map((line) => line.connectionId)).size !==
      parsed.data.length ||
    new Set(parsed.data.map((line) => line.wabaId + ':' + line.phoneNumberId))
      .size !== parsed.data.length
  )
    throw new DomainError('INTERNAL_ERROR');
  return parsed.data;
}

type ReviewedLineQuery = Pick<
  UniversalCallingQuery,
  'organizationId' | 'connectionId'
>;

export function reviewedLine(query: ReviewedLineQuery): ReviewedLine {
  const line = reviewedLines().find(
    (line) =>
      line.organizationId === query.organizationId &&
      line.connectionId === query.connectionId,
  );
  if (!line) throw new DomainError('FORBIDDEN');
  return line;
}

export async function currentCallingScope(
  request: Request,
  query: ReviewedLineQuery,
  expected: ReviewedLine,
) {
  const reviewed = reviewedLine(query);
  if (JSON.stringify(reviewed) !== JSON.stringify(expected))
    throw new DomainError('FORBIDDEN');
  const services = await universalServices(request);
  await universalOrganization(services, query.organizationId);
  const access = await whatsappAccessForClient(
    services.client,
    query.organizationId,
  );
  if (!access.manager && access.line !== query.connectionId)
    throw new DomainError('FORBIDDEN');
  // Public caller client + canonical RLS. Never decrypt provider credentials or
  // read secret connection columns for this read-only facade.
  const result = await services.client
    .from('whatsapp_business_connections')
    .select('id,organization_id,waba_id,phone_number_id,status')
    .eq('id', query.connectionId)
    .eq('organization_id', query.organizationId)
    .eq('status', 'connected')
    .maybeSingle();
  if (result.error)
    throw new DomainError(
      result.error.code === '42501' ? 'FORBIDDEN' : 'INTERNAL_ERROR',
    );
  if (!result.data) throw new DomainError('FORBIDDEN');
  const connection = connectionSchema.safeParse(result.data);
  if (!connection.success) throw new DomainError('INTERNAL_ERROR');
  if (
    connection.data.id !== reviewed.connectionId ||
    connection.data.organization_id !== reviewed.organizationId ||
    connection.data.waba_id !== reviewed.wabaId ||
    connection.data.phone_number_id !== reviewed.phoneNumberId
  )
    throw new DomainError('FORBIDDEN');
  return {
    userId: services.user.id,
    connection: connection.data,
    client: services.client,
  };
}

/** Directory choices disclose only connection IDs permitted by the same
 * canonical manager/assigned-line rule. No provider IDs or tokens leave here. */
async function callingLineChoices(
  request: Request,
  query: UniversalCallingLinesQuery,
) {
  const reviewed = reviewedLines().filter(
    (line) => line.organizationId === query.organizationId,
  );
  if (!universalStagingOrganizations().includes(query.organizationId))
    throw new DomainError('FORBIDDEN');
  const services = await universalServices(request);
  await universalOrganization(services, query.organizationId);
  const access = await whatsappAccessForClient(
    services.client,
    query.organizationId,
  );
  const eligible = reviewed.filter(
    (line) => access.manager || access.line === line.connectionId,
  );
  const choices = await Promise.all(
    eligible.map(async (line) => {
      const result = await services.client
        .from('whatsapp_business_connections')
        .select('id,organization_id,waba_id,phone_number_id,status')
        .eq('id', line.connectionId)
        .eq('organization_id', query.organizationId)
        .eq('status', 'connected')
        .maybeSingle();
      if (result.error)
        throw new DomainError(
          result.error.code === '42501' ? 'FORBIDDEN' : 'INTERNAL_ERROR',
        );
      if (!result.data) return null;
      const connection = connectionSchema.safeParse(result.data);
      if (!connection.success) throw new DomainError('INTERNAL_ERROR');
      if (
        connection.data.id !== line.connectionId ||
        connection.data.organization_id !== line.organizationId ||
        connection.data.waba_id !== line.wabaId ||
        connection.data.phone_number_id !== line.phoneNumberId
      )
        return null;
      return line;
    }),
  );
  return {
    userId: services.user.id,
    reviewed,
    choices: choices.filter((line): line is ReviewedLine => line !== null),
  };
}

async function callingLines(
  request: Request,
  query: UniversalCallingLinesQuery,
) {
  const first = await callingLineChoices(request, query);
  const latest = await callingLineChoices(request, query);
  if (latest.userId !== first.userId) throw new DomainError('UNAUTHENTICATED');
  if (JSON.stringify(first) !== JSON.stringify(latest))
    throw new DomainError('FORBIDDEN');
  const checked = universalCallingLinesResponseSchema.parse({
    version: 1,
    requestId: query.requestId,
    scope: { userId: first.userId, organizationId: query.organizationId },
    action: 'lines',
    lines: first.choices.map((line) => line.connectionId),
  });
  return universalJson(checked);
}

/** Fixed recent read operations only. No control request can reach a provider,
 * claim/presence RPC, TURN credential issuer or business writer through here.
 */
export async function universalCallingRead(request: Request) {
  try {
    requireUniversalStaging();
    const values = universalQuery(request, [
      'organizationId',
      'connectionId',
      'requestId',
      'action',
      'callId',
    ]);
    if (values.action === 'lines') {
      const parsed = universalCallingLinesQuerySchema.safeParse(values);
      if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
      return await callingLines(request, parsed.data);
    }
    const parsed = universalCallingQuerySchema.safeParse(values);
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const query = parsed.data;
    const reviewed = reviewedLine(query);
    const before = await currentCallingScope(request, query, reviewed);
    const base = {
      version: 1 as const,
      requestId: query.requestId,
      scope: { userId: before.userId, organizationId: query.organizationId },
      connectionId: query.connectionId,
    };
    let response: unknown;
    if (query.action === 'events') {
      const events = await recentWhatsAppCallEvents(
        query.organizationId,
        before.connection,
        UNIVERSAL_CALLING_WINDOW_SECONDS / 60,
        { providerMetadataOnly: true },
      );
      response = {
        ...base,
        action: 'events',
        callId: query.callId,
        events: events
          .filter((event) => event.id === query.callId)
          .slice(0, UNIVERSAL_CALLING_MAX_EVENTS),
        window: {
          seconds: UNIVERSAL_CALLING_WINDOW_SECONDS,
          complete: false,
          deletionsAuthoritative: false,
        },
      };
    } else {
      const call = await incomingWhatsAppCall(
        query.organizationId,
        query.connectionId,
      );
      let visible = false;
      if (call) {
        if (call.connection !== query.connectionId)
          throw new DomainError('INTERNAL_ERROR');
        // The current connection row alone cannot attest that an old call was
        // created under today's provider mapping. Require its reviewed-line offer.
        const events = await recentWhatsAppCallEvents(
          query.organizationId,
          before.connection,
          UNIVERSAL_CALLING_WINDOW_SECONDS / 60,
          { providerMetadataOnly: true },
        );
        visible =
          !events.some(
            (event) =>
              event.id === call.id &&
              ['terminate', 'reject', 'accept'].includes(event.event),
          ) &&
          events.some(
            (event) =>
              event.id === call.id &&
              event.direction === 'USER_INITIATED' &&
              event.event === 'connect' &&
              event.session?.sdp_type === 'offer' &&
              Number.isFinite(event.timestamp) &&
              Date.now() - event.timestamp * 1000 <= 90000 &&
              event.timestamp * 1000 - Date.now() <= 10000,
          );
      }
      response = {
        ...base,
        action: 'incoming',
        call:
          call && visible
            ? { id: call.id, remainingMs: Math.floor(call.remaining) }
            : null,
      };
    }
    const checked = universalCallingResponseSchema.safeParse(response);
    if (
      !checked.success ||
      new TextEncoder().encode(JSON.stringify(checked.data)).byteLength >
        UNIVERSAL_CALLING_RESPONSE_MAX_BYTES
    )
      throw new DomainError('INTERNAL_ERROR');
    const after = await currentCallingScope(request, query, reviewed);
    if (after.userId !== before.userId)
      throw new DomainError('UNAUTHENTICATED');
    return universalJson(checked.data);
  } catch (error) {
    return universalFailure(error);
  }
}
