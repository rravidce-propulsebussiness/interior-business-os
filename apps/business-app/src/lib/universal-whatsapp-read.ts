import 'server-only';
import { DomainError } from '@business-os/shared';
import {
  WHATSAPP_INBOX_PAGE_SIZE,
  WHATSAPP_READ_MAX_BYTES,
  whatsappContactSchema,
  whatsappInboxRowSchema,
  whatsappMessageSchema,
  whatsappReadQuerySchema,
  whatsappReadResponseSchema,
} from '@business-os/core/universal-whatsapp-read';
import { z } from 'zod';
import { reviewedLine, currentCallingScope } from './universal-calling-read';
import {
  requireUniversalStaging,
  universalDatabaseResult,
  universalFailure,
  universalJson,
  universalQuery,
} from './universal-request';

// The existing canonical RPC may contain provider IDs, quote metadata and call
// details. Project only the explicitly reviewed text fields, not its raw JSON.
const inbox = z.object({
  rows: z.array(whatsappInboxRowSchema.strip()).max(WHATSAPP_INBOX_PAGE_SIZE),
  total: z.number().int().nonnegative().safe(),
});
const thread = z.object({
  contact: whatsappContactSchema.strip(),
  rows: z.array(whatsappMessageSchema.strip()).max(100),
});

/** Transient staging conversation reads. No read receipts, message submission,
 * media download, provider access or persistent authorization. */
export async function universalWhatsAppRead(request: Request) {
  try {
    requireUniversalStaging();
    if (
      process.env.BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_READ_ENABLED !== 'true'
    )
      throw new DomainError('INTERNAL_ERROR');
    const parsed = whatsappReadQuerySchema.safeParse(
      universalQuery(request, [
        'organizationId',
        'connectionId',
        'requestId',
        'action',
        'page',
        'contactId',
        'waId',
      ]),
    );
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const query = parsed.data;
    const reviewed = reviewedLine(query);
    const before = await currentCallingScope(request, query, reviewed);
    if (request.signal.aborted) throw new DomainError('VALIDATION_FAILED');
    const page = query.action === 'inbox' ? Number(query.page) : 1;
    const result = universalDatabaseResult(
      await before.client.rpc('whatsapp_workspace_read', {
        p_organization_id: query.organizationId,
        p_connection_id: query.connectionId,
        p_section: query.action,
        p_page: page,
        p_search: '',
        ...(query.action === 'thread' ? { p_wa_id: query.waId } : {}),
      }),
    );
    const base = {
      version: 1,
      requestId: query.requestId,
      scope: { userId: before.userId, organizationId: query.organizationId },
      connectionId: query.connectionId,
      complete: false,
      deletionsAuthoritative: false,
    };
    let response: unknown;
    if (query.action === 'inbox') {
      const observed = inbox.safeParse(result);
      if (!observed.success) throw new DomainError('INTERNAL_ERROR');
      response = {
        ...base,
        action: 'inbox',
        page,
        rows: observed.data.rows,
        hasMore: page * WHATSAPP_INBOX_PAGE_SIZE < observed.data.total,
      };
    } else {
      const observed = thread.safeParse(result);
      if (
        !observed.success ||
        observed.data.contact.id !== query.contactId ||
        observed.data.contact.wa_id !== query.waId
      )
        throw new DomainError('FORBIDDEN');
      response = {
        ...base,
        action: 'thread',
        ...observed.data,
      };
    }
    const checked = whatsappReadResponseSchema.safeParse(response);
    if (
      !checked.success ||
      new TextEncoder().encode(JSON.stringify(checked.data)).byteLength >
        WHATSAPP_READ_MAX_BYTES
    )
      throw new DomainError('INTERNAL_ERROR');
    const after = await currentCallingScope(request, query, reviewed);
    if (after.userId !== before.userId)
      throw new DomainError('UNAUTHENTICATED');
    if (request.signal.aborted) throw new DomainError('VALIDATION_FAILED');
    return universalJson(checked.data);
  } catch (error) {
    return universalFailure(error);
  }
}
