import { z } from 'zod';

// Drafts deliberately retain incomplete input. Submission validation remains in
// the existing editor and authoritative conditions/pricing paths.
const text = z.string().max(10000);
export const termsDraftForm = z
  .object({
    validUntil: z.string().max(40),
    inclusions: text,
    exclusions: text,
    warranty: text,
    additional: text,
    workProgramme: text,
    termination: text,
    disputeResolution: text,
    customerNotes: text,
    internalNotes: text,
    discount: z
      .object({
        kind: z.enum(['none', 'fixed', 'percentage']),
        value: z.string().max(80),
      })
      .strict(),
  })
  .strict();
export const programDraftForm = z
  .object({
    mode: z.literal('program'),
    startDate: z.string().max(40),
    skipSundays: z.boolean(),
    values: z.record(z.string().max(300), z.string().max(100)),
    expandedStages: z.array(z.string().max(80)).max(30),
  })
  .strict();
export const paymentDraftForm = z
  .object({
    mode: z.literal('generic'),
    rows: z
      .array(
        z
          .object({
            name: z.string().max(100),
            percent: z.string().max(100),
            stageCodes: z.array(z.string().max(100)).max(100),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export const customPricingDraftForm = z
  .object({
    area: z.string().max(40),
    chosen: z.record(z.string().max(100), z.string().max(100)),
  })
  .strict();
export const interiorDraftForm = z
  .object({
    packageId: z.string().max(100),
    packageQuantity: z.string().max(40),
    entry: z
      .object({
        room: z.string().max(80),
        item: z.string().max(150),
        length: z.string().max(40),
        width: z.string().max(40),
        rate: z.string().max(40),
        plywood: z.string().max(120),
        finish: z.string().max(120),
        hardware: z.string().max(120),
        door: z.string().max(120),
        remarks: z.string().max(350),
      })
      .strict(),
  })
  .strict();
