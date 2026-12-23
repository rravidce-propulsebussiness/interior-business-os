import { z } from 'zod';

const count = z.number().int().nonnegative().nullable();
const schema = z.object({
  readiness: z.record(z.string(), z.boolean().nullable()),
  unfinished_tasks: count.optional(),
  open_snags: count.optional(),
  pending_inspections: count.optional(),
  open_purchase_orders: count.optional(),
  unposted_accepted_receipts: count.optional(),
  approved_handovers: count.optional(),
  commercial: z
    .array(
      z.object({
        contract_number: z.string(),
        currency: z.string(),
        invoice_outstanding: z.union([z.number(), z.string()]),
        unbilled_value: z.union([z.number(), z.string()]),
      }),
    )
    .nullable()
    .optional(),
});

export function closureSnapshot(value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success || !Object.hasOwn(result.data.readiness, 'ready'))
    return null;
  return result.data;
}
