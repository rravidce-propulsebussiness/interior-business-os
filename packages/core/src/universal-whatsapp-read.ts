import { z } from 'zod';

export const WHATSAPP_READ_MAX_BYTES = 2 * 1024 * 1024;
export const WHATSAPP_INBOX_PAGE_SIZE = 25;
const identity = z.uuid();
const waId = z.string().regex(/^[0-9]{5,32}$/);
const timestamp = z.iso.datetime({ offset: true });
const body = z.string().max(16384);
const kind = z.string().max(64);
const direction = z.enum(['inbound', 'outbound']);
const baseQuery = {
  organizationId: identity,
  connectionId: identity,
  requestId: identity,
};
export const whatsappReadQuerySchema = z.discriminatedUnion('action', [
  z
    .object({
      ...baseQuery,
      action: z.literal('inbox'),
      page: z.string().regex(/^[1-9][0-9]{0,3}$|^10000$/),
    })
    .strict(),
  z
    .object({
      ...baseQuery,
      action: z.literal('thread'),
      contactId: identity,
      waId,
    })
    .strict(),
]);
export type WhatsAppReadQuery = z.infer<typeof whatsappReadQuerySchema>;

export const whatsappContactSchema = z
  .object({
    id: identity,
    wa_id: waId,
    name: z.string().max(1024),
    opted_out: z.boolean(),
    last_message_at: timestamp,
  })
  .strict();
export const whatsappInboxRowSchema = whatsappContactSchema.extend({
  unread: z.boolean(),
  last_message: body,
  last_direction: z.union([direction, z.literal('')]),
  last_status: kind,
  last_type: kind,
});
export const whatsappMessageSchema = z
  .object({
    id: z
      .string()
      .regex(/^(?:call:)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i),
    direction,
    type: kind,
    body,
    status: kind,
    occurred_at: timestamp,
  })
  .strict();

const envelope = {
  version: z.literal(1),
  requestId: identity,
  scope: z.object({ userId: identity, organizationId: identity }).strict(),
  connectionId: identity,
  complete: z.literal(false),
  deletionsAuthoritative: z.literal(false),
};
export const whatsappReadResponseSchema = z.discriminatedUnion('action', [
  z
    .object({
      ...envelope,
      action: z.literal('inbox'),
      page: z.number().int().min(1).max(10000),
      rows: z.array(whatsappInboxRowSchema).max(WHATSAPP_INBOX_PAGE_SIZE),
      hasMore: z.boolean(),
    })
    .strict()
    .refine(
      ({ rows }) =>
        new Set(rows.map((row) => row.id)).size === rows.length &&
        new Set(rows.map((row) => row.wa_id)).size === rows.length,
    ),
  z
    .object({
      ...envelope,
      action: z.literal('thread'),
      contact: whatsappContactSchema,
      rows: z.array(whatsappMessageSchema).max(100),
    })
    .strict()
    .refine(
      ({ rows }) => new Set(rows.map((row) => row.id)).size === rows.length,
    ),
]);
export type WhatsAppReadResponse = z.infer<typeof whatsappReadResponseSchema>;
export type WhatsAppInboxRow = z.infer<typeof whatsappInboxRowSchema>;
export type WhatsAppContact = z.infer<typeof whatsappContactSchema>;
