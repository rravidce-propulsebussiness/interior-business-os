import { z } from 'zod';

/** Raw storage counts UTF-16 code units just like browser maxLength and the
 * native String.length budget. Pinned Zod string.max counts code points.
 * Keep submission's Unicode/semantic checks separate; never trim raw input. */
export function retainedRawString(maxUnits: number) {
  return z.string().refine((value) => value.length <= maxUnits, {
    message:
      'This text exceeds the phone field limit. Its earlier saved copy remains retained.',
  });
}
