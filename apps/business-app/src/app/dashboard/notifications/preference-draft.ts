import { preferenceSchema } from '@business-os/core/automation';
import { z } from 'zod';

// The user can pause halfway through typing a timezone. Validate the
// complete IANA identifier only when they explicitly submit.
export const preferenceDraft = preferenceSchema.extend({
  timezone: z.string().max(100).default('UTC'),
});
