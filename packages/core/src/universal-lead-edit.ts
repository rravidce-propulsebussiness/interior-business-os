import { z } from 'zod';
import {
  universalLeadIdentitySchema,
  universalLeadScopeSchema,
} from './universal-lead-snapshot';

/** A fixed staging protocol, not a workspace permission or an offline lease. */
export const UNIVERSAL_LEAD_EDIT_ORIGINAL_MAX_BYTES = 32768;
export const UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES = 65536;
export const UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES = 131072;
export const UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION = 2147483646;

function postgresText(value: string) {
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    if (point === 0 || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

function rawField(min: number, max: number) {
  return z.string().refine((value) => {
    const length = Array.from(value).length;
    return length >= min && length <= max && postgresText(value);
  });
}

/** Preserve all four raw strings. The canonical writer owns business rules;
 * this deliberately bounded lane neither trims nor reconstructs the original. */
export const universalLeadEditFieldsSchema = z
  .object({
    name: rawField(1, 120).refine((value) => /[^ ]/.test(value)),
    phone: rawField(3, 32),
    location: rawField(0, 200),
    notes: rawField(0, 2000),
  })
  .strict();

export const universalLeadEditBodySchema = z
  .object({
    leadId: universalLeadIdentitySchema,
    baseVersion: z
      .number()
      .int()
      .min(1)
      .max(UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION),
    fields: universalLeadEditFieldsSchema,
  })
  .strict();

/** SQL additionally rejects duplicate JSON object keys before accepting an
 * original. Every byte of the supplied JSON text is part of receipt identity. */
export function parseUniversalLeadEditBody(body: string) {
  if (
    body.length === 0 ||
    !postgresText(body) ||
    new TextEncoder().encode(body).byteLength >
      UNIVERSAL_LEAD_EDIT_ORIGINAL_MAX_BYTES
  )
    throw new Error('Invalid retained lead edit body');
  return universalLeadEditBodySchema.parse(JSON.parse(body));
}

export const universalLeadEditOriginalSchema = z
  .object({
    scope: universalLeadScopeSchema,
    id: universalLeadIdentitySchema,
    operation: z.literal('lead_edit'),
    body: z.string().refine((value) => {
      try {
        parseUniversalLeadEditBody(value);
        return true;
      } catch {
        return false;
      }
    }),
  })
  .strict();

export const universalLeadEditRequestSchema = z
  .object({ version: z.literal(1), original: universalLeadEditOriginalSchema })
  .strict();

export const universalLeadEditReceiptSchema = z
  .object({
    operation: z.literal('lead_edit'),
    submissionId: universalLeadIdentitySchema,
    leadId: universalLeadIdentitySchema,
    baseVersion: z
      .number()
      .int()
      .min(1)
      .max(UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION),
    committedVersion: z.number().int().min(2).max(2147483647),
  })
  .strict();

export const universalLeadEditConfirmedSchema = z
  .object({
    version: z.literal(1),
    outcome: z.literal('confirmed'),
    original: universalLeadEditOriginalSchema,
    receipt: universalLeadEditReceiptSchema,
  })
  .strict()
  .refine(({ original, receipt }) => {
    try {
      const body = parseUniversalLeadEditBody(original.body);
      return (
        receipt.submissionId === original.id &&
        receipt.leadId === body.leadId &&
        receipt.baseVersion === body.baseVersion &&
        receipt.committedVersion === body.baseVersion + 1
      );
    } catch {
      return false;
    }
  });

export const universalLeadEditUnknownSchema = z
  .object({
    version: z.literal(1),
    outcome: z.literal('unknown'),
    original: universalLeadEditOriginalSchema,
    receipt: z.null(),
  })
  .strict();

export const universalLeadEditResponseSchema = z.union([
  universalLeadEditConfirmedSchema,
  universalLeadEditUnknownSchema,
]);

export type UniversalLeadEditBody = z.infer<typeof universalLeadEditBodySchema>;
export type UniversalLeadEditOriginal = z.infer<
  typeof universalLeadEditOriginalSchema
>;
export type UniversalLeadEditRequest = z.infer<
  typeof universalLeadEditRequestSchema
>;
export type UniversalLeadEditConfirmed = z.infer<
  typeof universalLeadEditConfirmedSchema
>;
export type UniversalLeadEditResponse = z.infer<
  typeof universalLeadEditResponseSchema
>;

export function sameUniversalLeadEditOriginal(
  left: UniversalLeadEditOriginal,
  right: UniversalLeadEditOriginal,
) {
  return (
    left.scope.userId === right.scope.userId &&
    left.scope.organizationId === right.scope.organizationId &&
    left.id === right.id &&
    left.operation === right.operation &&
    left.body === right.body
  );
}
