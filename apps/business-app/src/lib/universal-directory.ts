import 'server-only';
import { canAccess } from '@business-os/auth';
import type { TenantAccessContext } from '@business-os/core';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  universalDatabaseResult,
  type UniversalServices,
} from './universal-request';

/** Explicit projections prevent a new database column (credentials, private
 * integration configuration, or financial internals) entering an offline cache. */
export const universalDirectory = {
  leads: {
    table: 'leads',
    columns:
      'id,organization_id,version,updated_at,lead_number,name,phone,email,location,lifecycle,stage_id,source_id,assigned_to,branch_id,priority,next_follow_up_at,notes',
    permission: 'lead.view',
    modules: ['crm'],
  },
  customers: {
    table: 'customers',
    columns:
      'id,organization_id,version,updated_at,status,customer_type,display_name,legal_name,phone,secondary_phone,email,notes,is_sales_prospect',
    permission: 'customer.view',
    modules: ['crm', 'quotation'],
  },
  projects: {
    table: 'projects',
    columns:
      'id,organization_id,version,updated_at,customer_id,name,code,industry_id,branch_id,project_type,site_address,status,notes,assigned_user_id,is_sales_prospect,removed_from_workspace',
    permission: 'project.view',
    modules: ['projects'],
  },
  quotations: {
    table: 'quotations',
    columns:
      'id,organization_id,version,updated_at,customer_id,project_id,quotation_number,current_revision_id,status',
    permission: 'quotation.view',
    modules: ['quotation'],
  },
  boq: {
    table: 'construction_boq_documents',
    columns:
      'id,organization_id,version,updated_at,project_id,quotation_revision_id,title,status,currency',
    permission: 'estimate.view',
    modules: ['projects'],
  },
  cutlist: {
    table: 'interior_cutlist_projects',
    columns: 'id,organization_id,version,updated_at,project_id,lead_id,title',
    permission: 'estimate.view',
    modules: ['projects'],
  },
  invoices: {
    table: 'invoices',
    columns:
      'id,organization_id,version,updated_at,contract_id,customer_id,project_id,invoice_number,invoice_type,currency,status,issue_date,due_date,subtotal,discount,taxable_amount,tax_amount,total',
    permission: 'invoice.view',
    modules: ['billing'],
  },
} as const;

export const universalEntitySchema = z.enum([
  'leads',
  'customers',
  'projects',
  'quotations',
  'boq',
  'cutlist',
  'invoices',
]);
export type UniversalEntity = z.infer<typeof universalEntitySchema>;

const cursorSchema = z
  .object({
    version: z.literal(1),
    userId: z.uuid(),
    organizationId: z.uuid(),
    entity: universalEntitySchema,
    afterId: z.uuid(),
  })
  .strict();

export function universalPageCursor(
  cursor: string | undefined,
  scope: { userId: string; organizationId: string; entity: UniversalEntity },
) {
  if (!cursor) return null;
  if (cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor))
    throw new DomainError('VALIDATION_FAILED');
  try {
    const decoded = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
    );
    if (
      decoded.userId !== scope.userId ||
      decoded.organizationId !== scope.organizationId ||
      decoded.entity !== scope.entity
    )
      throw new DomainError('VALIDATION_FAILED');
    return decoded.afterId;
  } catch {
    throw new DomainError('VALIDATION_FAILED');
  }
}

export function encodeUniversalPageCursor(value: z.infer<typeof cursorSchema>) {
  return Buffer.from(JSON.stringify(cursorSchema.parse(value))).toString(
    'base64url',
  );
}

export function requireUniversalDirectoryPermission(
  context: TenantAccessContext,
  entity: UniversalEntity,
) {
  const spec = universalDirectory[entity];
  if (
    !spec.modules.some((moduleKey) =>
      canAccess(context, {
        organizationId: context.organizationId,
        permission: spec.permission,
        moduleKey,
      }),
    )
  )
    throw new DomainError('FORBIDDEN');
}

export async function loadUniversalDirectory(
  services: UniversalServices,
  context: TenantAccessContext,
  entity: UniversalEntity,
  pageSize: number,
  cursor: string | undefined,
) {
  requireUniversalDirectoryPermission(context, entity);
  const scope = {
    userId: services.user.id,
    organizationId: context.organizationId,
    entity,
  };
  const afterId = universalPageCursor(cursor, scope);
  const spec = universalDirectory[entity];
  let query = services.client
    .from(spec.table)
    // The fixed allowlist is runtime-validated below. Widen the projection
    // here so PostgREST does not expand every cross-product of table/column
    // literal unions during the full workspace TypeScript check.
    .select<string>(spec.columns)
    .eq('organization_id', context.organizationId)
    .order('id', { ascending: true })
    .limit(pageSize + 1);
  if (afterId) query = query.gt('id', afterId);
  const data: unknown = universalDatabaseResult(await query);
  const rows = z
    .array(z.object({ id: z.uuid(), organization_id: z.uuid() }).passthrough())
    .safeParse(data);
  if (
    !rows.success ||
    rows.data.some((row) => row.organization_id !== context.organizationId)
  )
    throw new DomainError('INTERNAL_ERROR');
  const hasMore = rows.data.length > pageSize;
  const records = rows.data.slice(0, pageSize);
  const last = records.at(-1);
  return {
    version: 1 as const,
    scope: { userId: scope.userId, organizationId: scope.organizationId },
    entity,
    records,
    pagination: {
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeUniversalPageCursor({
              version: 1,
              ...scope,
              afterId: last.id,
            })
          : null,
    },
    // This is an RLS-protected directory page. A complete incremental feed
    // needs canonical deletion/change receipts; a page must never purge cache.
    snapshot: {
      kind: 'directory-page' as const,
      complete: false as const,
      deletionsAuthoritative: false as const,
    },
  };
}
