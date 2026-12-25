import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { DomainError } from '@business-os/shared';

const headers = { 'Cache-Control': 'private, no-store' };
const domainSchema = z.enum([
  'lead',
  'quotation',
  'customer',
  'project',
  'invoice',
  'payment',
]);
const revisionSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,15})$/)
  .transform((value) => Number(value))
  .refine((value) => Number.isSafeInteger(value) && value >= 0);

const querySchema = z
  .object({
    domain: domainSchema,
    after: revisionSchema.default(0),
    generation: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();

const responseSchema = z
  .object({
    complete: z.boolean(),
    domain: domainSchema,
    generation: z.uuid().nullable(),
    headRevision: z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/),
    floorRevision: z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/),
    hasMore: z.boolean(),
    changes: z.array(
      z
        .object({
          recordId: z.uuid(),
          revision: z.string().regex(/^[1-9][0-9]{0,18}$/),
          action: z.enum(['upsert', 'delete']),
        })
        .strict(),
    ),
  })
  .strict();

const deny = (status: number) =>
  Response.json({ complete: false }, { status, headers });

/**
 * Commit-ordered incremental change feed metadata for Leads, Quotations and
 * Customers. Only (recordId, revision, action) metadata is returned; record
 * contents continue to flow through existing RLS-enforced loaders.
 */
export async function GET(request: Request) {
  try {
    const scope = request.headers.get('x-workspace-scope');
    if (!scope || scope.length !== 73) return deny(400);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = querySchema.safeParse(params);
    if (!parsed.success) return deny(400);
    const services = await serverServices();
    const user = await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) return deny(403);
    const expectedScope = user.id + ':' + active.organizationId;
    if (scope !== expectedScope) return deny(403);

    const { domain, after, generation, limit } = parsed.data;
    const permission =
      domain === 'lead'
        ? 'lead.view'
        : domain === 'quotation'
          ? 'quotation.view'
          : domain === 'customer'
            ? 'customer.view'
            : domain === 'project'
              ? 'project.view'
              : domain === 'invoice'
                ? 'invoice.view'
                : 'payment.view';
    await services.authorization.requirePermission(
      active.organizationId,
      permission,
    );

    const { data, error } = await services.client.rpc(
      'mobile_domain_feed_since',
      {
        p_org: active.organizationId,
        p_domain: domain,
        p_after_revision: after,
        ...(generation ? { p_generation: generation } : {}),
        p_limit: limit,
      },
    );
    if (error) {
      if (error.code === '42501') return deny(403);
      if (error.code === '22023') return deny(400);
      return deny(503);
    }
    const body = responseSchema.safeParse(data);
    if (!body.success || body.data.domain !== domain) return deny(503);
    return Response.json(
      { mobileScope: expectedScope, ...body.data },
      { headers },
    );
  } catch (error) {
    if (error instanceof DomainError && error.code === 'UNAUTHENTICATED')
      return deny(401);
    if (error instanceof DomainError && error.code === 'FORBIDDEN')
      return deny(403);
    return deny(503);
  }
}
