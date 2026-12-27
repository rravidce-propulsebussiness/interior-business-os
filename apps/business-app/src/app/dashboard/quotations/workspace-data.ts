import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { DomainError, idSchema } from '@business-os/shared';
import { commercialSearchResultSchema } from '@business-os/core/commercial';
import { commercialServices } from '../commercial/service';
import {
  quotationDirectoryProps,
  quotationDirectoryQuery,
  selectQuotationDirectory,
} from './quotation-directory-projector';
import type {
  QuotationDirectoryData,
  QuotationDirectoryRecord,
  QuotationListRevision,
  QuotationListRow,
  VisibleQuotation,
} from './quotation-directory-types';

type Services = Awaited<ReturnType<typeof commercialServices>>;
type RpcReply = { data: unknown; error: { code?: string } | null };
const permissions = (
  allowed: (permission: string, module: string) => boolean,
) => ({
  view: allowed('quotation.view', 'quotation'),
  canCreate: allowed('quotation.create', 'quotation'),
  canEdit: allowed('quotation.edit', 'quotation'),
  canRemove: allowed('quotation.delete', 'quotation'),
});
function checked<T>(result: {
  data: T | null;
  error: { code?: string } | null;
}): T {
  if (result.error)
    throw new DomainError(
      result.error.code === '42501' ? 'FORBIDDEN' : 'INTERNAL_ERROR',
    );
  if (result.data === null) throw new DomainError('INTERNAL_ERROR');
  return result.data;
}
async function chunks<T, R>(
  items: T[],
  load: (batch: T[]) => Promise<R[]>,
): Promise<R[]> {
  const batches: T[][] = [];
  for (let offset = 0; offset < items.length; offset += 100)
    batches.push(items.slice(offset, offset + 100));
  const result: R[] = [];
  for (let offset = 0; offset < batches.length; offset += 4)
    for (const rows of await Promise.all(
      batches.slice(offset, offset + 4).map(load),
    ))
      result.push(...rows);
  return result;
}
async function completeRevisions(s: Services): Promise<QuotationListRow[]> {
  const seen = new Set<string>();
  const validate = (raw: unknown, page: number, total?: number) => {
    const result = commercialSearchResultSchema.parse(raw);
    if (
      !Number.isSafeInteger(result.total) ||
      result.total > 5000 ||
      result.page !== page ||
      (total !== undefined && result.total !== total) ||
      result.rows.length !==
        Math.min(25, Math.max(0, result.total - (page - 1) * 25))
    )
      throw new DomainError('VALIDATION_FAILED');
    for (const row of result.rows) {
      if (
        seen.has(row.id) ||
        !Number.isSafeInteger(row.revision_number) ||
        (row.revision_number ?? 0) < 1 ||
        !['draft', 'issued', 'superseded', 'cancelled'].includes(row.status)
      )
        throw new DomainError('VALIDATION_FAILED');
      seen.add(row.id);
    }
    return result;
  };
  const first = validate(
    await s.commercial.search(s.org, 'quotations', '', 1, ''),
    1,
  );
  const rows: QuotationListRow[] = [...first.rows];
  for (let start = 2; start <= Math.ceil(first.total / 25); start += 4) {
    const pages = Array.from(
      { length: Math.min(4, Math.ceil(first.total / 25) - start + 1) },
      (_, index) => start + index,
    );
    const results = await Promise.all(
      pages.map((page) =>
        s.commercial.search(s.org, 'quotations', '', page, ''),
      ),
    );
    results.forEach((result, index) =>
      rows.push(...validate(result, pages[index]!, first.total).rows),
    );
  }
  if (rows.length !== first.total) throw new DomainError('VALIDATION_FAILED');
  return rows;
}
function exactIds<T extends { id: string; organization_id: string }>(
  rows: T[],
  ids: string[],
  org: string,
) {
  const allowed = new Set(ids);
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.organization_id !== org || !allowed.has(row.id))
      throw new DomainError('FORBIDDEN');
    if (seen.has(row.id)) throw new DomainError('VALIDATION_FAILED');
    seen.add(row.id);
  }
  if (seen.size !== allowed.size) throw new DomainError('VALIDATION_FAILED');
  return new Map(rows.map((row) => [row.id, row]));
}

/** A complete authorized inventory is grouped before pagination. Loading it is
 * read-only: neither Final selection nor revision lifecycle changes here. */
export async function loadQuotationDirectory(): Promise<{
  organizationId: string;
  userId: string;
  accountEmail: string;
  data: QuotationDirectoryData;
}> {
  const s = await commercialServices('quotation.view', 'quotation', true);
  const before = await activeOrganization();
  const allowed = permissions(s.allowed);
  if (
    !before ||
    before.organizationId !== s.org ||
    before.userId !== s.context.userId ||
    !allowed.view
  )
    throw new DomainError('FORBIDDEN');
  const [organization, user, industries] = await Promise.all([
    s.repository.organization(s.org),
    s.authorization.requireAuthenticatedUser(),
    s.repository.industries().catch(() => []),
  ]);
  if (!organization) throw new DomainError('INTERNAL_ERROR');
  if (organization.id !== s.org || user.id !== before.userId)
    throw new DomainError('FORBIDDEN');
  const raw = await completeRevisions(s);
  const revisionIds = raw.map((row) => row.id);
  const links = await chunks(revisionIds, async (ids) =>
    checked(
      await s.client
        .from('quotation_revisions')
        .select('id,organization_id,quotation_id,version,project_id,created_at')
        .eq('organization_id', s.org)
        .in('id', ids),
    ),
  );
  const revisions = exactIds(links, revisionIds, s.org);
  for (const row of links)
    if (
      !idSchema.safeParse(row.quotation_id).success ||
      !idSchema.safeParse(row.project_id).success ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      !Number.isFinite(Date.parse(row.created_at))
    )
      throw new DomainError('VALIDATION_FAILED');
  const quotationIds = [...new Set(links.map((row) => row.quotation_id))];
  const roots = await chunks(quotationIds, async (ids) =>
    checked(
      await s.client
        .from('quotations')
        .select(
          'id,organization_id,quotation_number,customer_id,created_at,status',
        )
        .eq('organization_id', s.org)
        .in('id', ids),
    ),
  );
  const rootById = exactIds(roots, quotationIds, s.org);
  for (const row of roots)
    if (
      !idSchema.safeParse(row.customer_id).success ||
      !Number.isFinite(Date.parse(row.created_at))
    )
      throw new DomainError('VALIDATION_FAILED');
  const candidates = new Map<
    string,
    { latest: QuotationListRow; issued: QuotationListRow | null }
  >();
  for (const row of raw) {
    const root = rootById.get(revisions.get(row.id)!.quotation_id)!;
    if (row.quotation_number !== root.quotation_number)
      throw new DomainError('VALIDATION_FAILED');
    if (
      !['draft', 'issued'].includes(row.status) ||
      root.status === 'cancelled'
    )
      continue;
    const previous = candidates.get(root.id);
    if (!previous)
      candidates.set(root.id, {
        latest: row,
        issued: row.status === 'issued' ? row : null,
      });
    else {
      if (row.revision_number! > previous.latest.revision_number!)
        previous.latest = row;
      if (
        row.status === 'issued' &&
        (!previous.issued ||
          row.revision_number! > previous.issued.revision_number!)
      )
        previous.issued = row;
    }
  }
  const selectedIds = [
    ...new Set(
      [...candidates.values()].flatMap(({ latest, issued }) => [
        latest.id,
        ...(issued ? [issued.id] : []),
      ]),
    ),
  ];
  const projectIds = [
    ...new Set(selectedIds.map((id) => revisions.get(id)!.project_id)),
  ];
  const projects = await chunks(projectIds, async (ids) =>
    checked(
      await s.client
        .from('projects')
        .select('id,organization_id,industry_id')
        .eq('organization_id', s.org)
        .in('id', ids),
    ),
  );
  // Quotation view rights need not include project view rights. Missing project
  // labels stay unspecified; canonical customer identity comes from the quote.
  if (
    projects.some(
      (row) => row.organization_id !== s.org || !projectIds.includes(row.id),
    )
  )
    throw new DomainError('FORBIDDEN');
  const projectById = new Map(projects.map((row) => [row.id, row]));
  const industryById = new Map(industries.map((row) => [row.id, row.name]));
  const count = await s.client
    .from('quotations')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', s.org)
    .neq('status', 'cancelled');
  const companyQuotationCount =
    !count.error && Number.isSafeInteger(count.count) && count.count! >= 0
      ? count.count!
      : null;
  const sharedIds = new Set<string>();
  const finalByCustomer: Record<string, string> = {};
  const manualByCustomer: Record<string, string> = {};
  const finalEligibility: Record<string, boolean> = {};
  let sharingAvailable = true;
  let finalStatusAvailable = true;
  const rpc = (
    s.client.rpc as unknown as (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<RpcReply>
  ).bind(s.client);
  const tasks: Array<() => Promise<void>> = [];
  const schedule = (
    ids: string[],
    task: (batch: string[]) => Promise<void>,
  ) => {
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      tasks.push(() => task(batch));
    }
  };
  schedule(selectedIds, async (ids) => {
    const response = await rpc('quotation_shared_revisions', {
      p_organization_id: s.org,
      p_revision_ids: ids,
    }).catch(() => null);
    if (
      !response ||
      response.error ||
      !Array.isArray(response.data) ||
      response.data.some((id) => typeof id !== 'string' || !ids.includes(id))
    ) {
      sharingAvailable = false;
      return;
    }
    response.data.forEach((id: string) => sharedIds.add(id));
  });
  const customerIds = [
    ...new Set(
      [...candidates.keys()].map((id) => rootById.get(id)!.customer_id),
    ),
  ];
  for (const [name, output] of [
    ['quotation_final_choices', finalByCustomer],
    ['quotation_final_marked', manualByCustomer],
  ] as const)
    schedule(customerIds, async (ids) => {
      const response = await rpc(name, {
        p_org: s.org,
        p_customer_ids: ids,
      }).catch(() => null);
      if (
        !response ||
        response.error ||
        !response.data ||
        typeof response.data !== 'object' ||
        Array.isArray(response.data) ||
        Object.entries(response.data).some(
          ([id, value]) =>
            !ids.includes(id) || !idSchema.safeParse(value).success,
        )
      ) {
        finalStatusAvailable = false;
        return;
      }
      Object.assign(output, response.data);
    });
  schedule([...candidates.keys()], async (ids) => {
    const response = await rpc('quotation_final_eligible', {
      p_org: s.org,
      p_quotation_ids: ids,
    }).catch(() => null);
    if (
      !response ||
      response.error ||
      !response.data ||
      typeof response.data !== 'object' ||
      Array.isArray(response.data) ||
      Object.entries(response.data).some(
        ([id, value]) => !ids.includes(id) || typeof value !== 'boolean',
      )
    ) {
      finalStatusAvailable = false;
      return;
    }
    Object.assign(finalEligibility, response.data);
  });
  for (let offset = 0; offset < tasks.length; offset += 4)
    await Promise.all(tasks.slice(offset, offset + 4).map((task) => task()));
  const visible = (row: QuotationListRow): VisibleQuotation => {
    const link = revisions.get(row.id)!;
    const root = rootById.get(link.quotation_id)!;
    const project = projectById.get(link.project_id);
    const revision: QuotationListRevision = {
      id: link.id,
      quotation_id: link.quotation_id,
      version: link.version,
      project_id: link.project_id,
      created_at: link.created_at,
    };
    return {
      row,
      revision,
      customerId: root.customer_id,
      industry:
        (project?.industry_id ? industryById.get(project.industry_id) : null) ||
        'Not specified',
      createdAt: root.created_at,
      preview: '/dashboard/quotations/' + row.id + '/preview',
      editor: '/dashboard/quotations/' + row.id + '/studio',
      shared: sharedIds.has(row.id),
    };
  };
  const records: QuotationDirectoryRecord[] = [...candidates]
    .map(([id, { latest, issued }]) => {
      const root = rootById.get(id)!;
      return {
        id,
        quotationNumber: root.quotation_number,
        createdAt: root.created_at,
        customerId: root.customer_id,
        hasIssued: issued !== null,
        issuedShared: Boolean(issued && sharedIds.has(issued.id)),
        latest: visible(latest),
        issued: issued && issued.id !== latest.id ? visible(issued) : null,
      };
    })
    .sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    );
  const [after, current] = await Promise.all([
    activeOrganization(),
    s.authorization.requirePermission(s.org, 'quotation.view', {
      moduleKey: 'quotation',
    }),
  ]);
  const fresh = permissions((permission, moduleKey) =>
    canAccess(current, { organizationId: s.org, permission, moduleKey }),
  );
  if (
    !after ||
    after.userId !== before.userId ||
    after.organizationId !== s.org ||
    current.userId !== before.userId ||
    current.organizationId !== s.org ||
    JSON.stringify(fresh) !== JSON.stringify(allowed)
  )
    throw new DomainError('FORBIDDEN');
  return {
    organizationId: s.org,
    userId: before.userId,
    accountEmail: user.email ?? '',
    data: {
      organizationId: s.org,
      organization: {
        name: organization.name,
        default_currency: organization.default_currency,
      },
      directoryComplete: true,
      records,
      companyQuotationCount,
      canCreate: allowed.canCreate,
      canEdit: allowed.canEdit,
      canRemove: allowed.canRemove,
      sharingAvailable,
      finalStatusAvailable,
      finalEntries: Object.entries(finalByCustomer),
      manualByCustomer,
      finalEligibility,
    },
  };
}

export async function loadQuotations({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; status?: string }>;
}) {
  const query = quotationDirectoryQuery(await searchParams);
  const result = await loadQuotationDirectory();
  const selected = selectQuotationDirectory(result.data, query);
  return {
    accountEmail: result.accountEmail,
    ...quotationDirectoryProps(selected.data, selected.selection),
  };
}
