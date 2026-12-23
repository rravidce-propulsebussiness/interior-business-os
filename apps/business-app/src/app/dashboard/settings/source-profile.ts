import { z } from 'zod';
export const sourceSchema = z.object({
  description: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  services: z
    .array(z.object({ industry: z.string(), service: z.string() }))
    .optional(),
  locations: z
    .array(z.object({ city: z.string(), state: z.string() }))
    .optional(),
  syncedAt: z.string(),
});
