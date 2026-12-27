import { z } from 'zod';

const uuid = z
  .string()
  .regex(
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
const access = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.literal(true),
    view: z.literal(true),
  })
  .strict();
const scope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), projectId: uuid }).strict(),
  z.object({ kind: z.literal('company'), projectId: z.null() }).strict(),
]);
const maxBytes = 1048576;
function bounded(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= maxBytes;
}

/** These are navigation labels only. A selected scope loads its own source. */
export const operationStockScopesSchema = z
  .object({
    organizationId: uuid,
    actorId: uuid,
    access,
    scopes: z
      .array(z.object({ scope, label: z.string().min(1).max(2000) }).strict())
      .max(251),
  })
  .strict()
  .refine((value) => {
    const keys = value.scopes.map((item) => item.scope.projectId ?? 'company');
    return new Set(keys).size === keys.length && bounded(value);
  });
export type OperationStockScopeDirectory = z.infer<
  typeof operationStockScopesSchema
>;

export const operationStockBalanceRowSchema = z
  .object({
    location_id: uuid,
    lot_id: uuid,
    variant_id: uuid,
    location: z.string(),
    material: z.string(),
    unit: z.string(),
    available: z
      .string()
      .max(128)
      .regex(/^-?[0-9]+(?:\.[0-9]{1,6})?$/),
  })
  .strict();
export const operationStockBalanceResultSchema = z
  .object({
    rows: z.array(operationStockBalanceRowSchema).max(25),
    total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    page: z.number().int().min(1).max(10000),
  })
  .strict()
  .refine((value) => {
    const keys = value.rows.map((row) => row.location_id + ':' + row.lot_id);
    return (
      value.total >= value.rows.length && new Set(keys).size === keys.length
    );
  });
/** A complete canonical page, not a complete inventory or a write grant.
 * Null projectId means the existing unfiltered RLS read, never company authoring. */
export const operationStockBalancesSchema = z
  .object({
    organizationId: uuid,
    actorId: uuid,
    projectId: uuid.nullable(),
    access,
    result: operationStockBalanceResultSchema,
    canConsume: z.boolean(),
  })
  .strict()
  .refine(
    (value) =>
      (value.projectId !== null || !value.canConsume) && bounded(value),
  );
export type OperationStockBalancesPage = z.infer<
  typeof operationStockBalancesSchema
>;

export function operationStockBalanceRoute(value: string): {
  projectId: string | null;
  page: number;
  module: string;
} | null {
  try {
    const url = new URL(value);
    if (
      url.pathname !== '/dashboard/operations/stock' ||
      url.hash ||
      url.username ||
      url.password ||
      [...url.searchParams.keys()].some(
        (key) =>
          !['project', 'page'].includes(key) ||
          url.searchParams.getAll(key).length !== 1,
      )
    )
      return null;
    const projectId = url.searchParams.get('project');
    const rawPage = url.searchParams.get('page');
    if (
      (projectId !== null && !uuid.safeParse(projectId).success) ||
      (rawPage !== null && !/^(?:[1-9][0-9]{0,3}|10000)$/.test(rawPage))
    )
      return null;
    const page = rawPage === null ? 1 : Number(rawPage);
    return {
      projectId,
      page,
      module: 'operation-stock-balances:' + (projectId ?? 'all') + ':' + page,
    };
  } catch {
    return null;
  }
}
