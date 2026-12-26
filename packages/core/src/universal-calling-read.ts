import { z } from 'zod';

// Transient calling observations only. This contract grants no call control,
// authoritative history, offline permission or mutation-recovery evidence.
export const UNIVERSAL_CALLING_RESPONSE_MAX_BYTES = 1048576;
export const UNIVERSAL_CALLING_MAX_EVENTS = 50;
export const UNIVERSAL_CALLING_WINDOW_SECONDS = 180;
export const universalCallingIdentitySchema = z.uuid();
export const universalCallingCallIdSchema = z
  .string()
  .min(5)
  .max(256)
  .regex(/^[A-Za-z0-9._:+/=\-]+$/);
const baseQuery = {
  organizationId: universalCallingIdentitySchema,
  connectionId: universalCallingIdentitySchema,
  requestId: universalCallingIdentitySchema,
};
export const universalCallingQuerySchema = z.discriminatedUnion('action', [
  z.object({ ...baseQuery, action: z.literal('incoming') }).strict(),
  z
    .object({
      ...baseQuery,
      action: z.literal('events'),
      callId: universalCallingCallIdSchema,
    })
    .strict(),
]);
export const universalCallingEventSchema = z
  .object({
    id: universalCallingCallIdSchema,
    event: z.string().regex(/^[a-z_]{1,64}$/),
    direction: z.enum(['USER_INITIATED', 'BUSINESS_INITIATED']),
    from: z.string().max(128),
    to: z.string().max(128),
    timestamp: z.number().int().safe().nonnegative(),
    session: z
      .object({
        sdp_type: z.enum(['offer', 'answer']),
        sdp: z.string().min(1).max(150000),
      })
      .strict()
      .optional(),
  })
  .strict();
const baseResponse = {
  version: z.literal(1),
  requestId: universalCallingIdentitySchema,
  scope: z
    .object({
      userId: universalCallingIdentitySchema,
      organizationId: universalCallingIdentitySchema,
    })
    .strict(),
  connectionId: universalCallingIdentitySchema,
};
export const universalCallingResponseSchema = z.discriminatedUnion('action', [
  z
    .object({
      ...baseResponse,
      action: z.literal('incoming'),
      call: z
        .object({
          id: universalCallingCallIdSchema,
          remainingMs: z.number().int().positive().max(60000),
        })
        .strict()
        .nullable(),
    })
    .strict(),
  z
    .object({
      ...baseResponse,
      action: z.literal('events'),
      callId: universalCallingCallIdSchema,
      events: z
        .array(universalCallingEventSchema)
        .max(UNIVERSAL_CALLING_MAX_EVENTS),
      window: z
        .object({
          seconds: z.literal(UNIVERSAL_CALLING_WINDOW_SECONDS),
          complete: z.literal(false),
          deletionsAuthoritative: z.literal(false),
        })
        .strict(),
    })
    .strict(),
]);
export type UniversalCallingQuery = z.infer<typeof universalCallingQuerySchema>;
export type UniversalCallingResponse = z.infer<
  typeof universalCallingResponseSchema
>;
export type UniversalCallingEvent = z.infer<typeof universalCallingEventSchema>;

/** Reviewed line choices are not call authority or durable workspace grants. */
export const universalCallingLinesQuerySchema = z
  .object({
    organizationId: universalCallingIdentitySchema,
    requestId: universalCallingIdentitySchema,
    action: z.literal('lines'),
  })
  .strict();

export const universalCallingLinesResponseSchema = z
  .object({
    version: z.literal(1),
    requestId: universalCallingIdentitySchema,
    scope: z
      .object({
        userId: universalCallingIdentitySchema,
        organizationId: universalCallingIdentitySchema,
      })
      .strict(),
    action: z.literal('lines'),
    lines: z.array(universalCallingIdentitySchema).max(50),
  })
  .strict()
  .refine((value) => new Set(value.lines).size === value.lines.length);

export type UniversalCallingLinesQuery = z.infer<
  typeof universalCallingLinesQuerySchema
>;
export type UniversalCallingLinesResponse = z.infer<
  typeof universalCallingLinesResponseSchema
>;
