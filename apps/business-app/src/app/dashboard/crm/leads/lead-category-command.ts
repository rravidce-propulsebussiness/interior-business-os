import { z } from 'zod';

/** One service change, pinned to the original lead revision. */
export const leadCategoryCommand = z
  .object({
    leadId: z.uuid(),
    version: z.number().int().positive().max(2147483647),
    category: z.enum(['construction', 'interior']),
  })
  .strict();
