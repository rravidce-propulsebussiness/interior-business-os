import { z } from 'zod';

/**
 * Server-side persistence contract for the single structural drawing.
 * Keep new schedule arrays here: the default z.object() behavior strips keys
 * not explicitly declared, which would silently erase measured quantities.
 */
export const structuralDesignSchema = z.object({
  footings: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
  legacyFootings: z.boolean().optional(),
  columnStockLengthMm: z.number().int().min(6000).max(24000).optional(),
  columnCutLossMm: z.number().int().min(0).max(20).optional(),
  columns: z
    .array(z.record(z.string(), z.unknown()))
    .max(400)
    .refine((columns) => {
      const counts = new Map<string, number>();
      for (const column of columns) {
        const stage = String(column.stage || 'Foundation');
        counts.set(stage, (counts.get(stage) ?? 0) + 1);
      }
      return [...counts.values()].every((count) => count <= 20);
    }, 'Use no more than 20 column types per stage.'),
  beams: z.array(z.record(z.string(), z.unknown())).max(20),
  plinthBeams: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
  slabPanels: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
  staircases: z.array(z.record(z.string(), z.unknown())).max(60).optional(),
  plinthRunFeet: z.number().finite().nonnegative(),
  settings: z.record(z.string().max(40), z.number().finite()).optional(),
});
