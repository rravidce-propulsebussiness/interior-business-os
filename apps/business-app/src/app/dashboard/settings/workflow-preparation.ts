import { z } from 'zod';
import {
  companyConstructionStage,
  companyStageItem,
} from '@business-os/core/company-construction-defaults';

// Phone-only editing shape. Keep intermediate values verbatim; do not
// coerce, trim, or treat them as a publishable company programme.
const rawItem = companyStageItem.extend({
  title: z.string().max(1800),
  days: z.number().finite(),
  guideText: z.string().max(18000).optional(),
  guideVideoUrl: z.string().max(10000).optional(),
});

const rawStage = companyConstructionStage.extend({
  name: z.string().max(1000),
  description: z.string().max(3000).optional(),
  percent: z.number().finite().optional(),
  days: z.number().finite(),
  items: z.array(rawItem).max(200),
});

export const workflowPreparationRows = z
  .array(rawStage)
  .max(50)
  .superRefine((rows, context) => {
    const stages = new Set<string>();
    const items = new Set<string>();
    for (const stage of rows) {
      if (stages.has(stage.id))
        context.addIssue({ code: 'custom', message: 'Repeated stage ID.' });
      stages.add(stage.id);
      for (const item of stage.items) {
        if (items.has(item.id))
          context.addIssue({ code: 'custom', message: 'Repeated item ID.' });
        items.add(item.id);
      }
    }
  });
