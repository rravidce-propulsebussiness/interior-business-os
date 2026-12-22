import 'server-only';
import { activeOrganization } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { DomainError, idSchema } from '@business-os/shared';
import { documentHeaderSchema } from '@business-os/core/quotation-document';
import { parseSftEstimate } from '@business-os/core/sft-quotation';
import { parseCustomBrandQuote } from '@business-os/core/custom-brand-quote';
import { lineSnapshotSchema } from '@business-os/quotation-engine';
import { createConstructionRatesRepository } from '@business-os/database/construction-rates';
import type { Database } from '@business-os/database';
import { createConstructionPackagesRepository } from '@business-os/database/construction-packages';
import { createQuotationPackagesRepository } from '@business-os/database/quotation-packages';
import { commercialServices } from '../../../commercial/service';
import { loadContractHandoff } from '../../../finance/contract-handoff-data';
import { renderQuotationSnapshot } from '../../document';
import type {
  QuotationStudioData,
  QuotationStudioWorkspace,
} from './studio-types';

type Services = Awaited<ReturnType<typeof commercialServices>>;
const rights = (allowed: (permission: string, module: string) => boolean) => ({
  view: allowed('quotation.view', 'quotation'),
  edit: allowed('quotation.edit', 'quotation'),
  overrideRate: allowed('quotation.override_rate', 'quotation'),
  pricing: allowed('pricing.view', 'pricing'),
  share: allowed('quotation.share', 'quotation'),
  create: allowed('quotation.create', 'quotation'),
  discount: allowed('quotation.discount', 'quotation'),
});
function checked<T>(reply: {
  data: T | null;
  error: { code?: string } | null;
}): T | null {
  if (reply.error)
    throw new DomainError(
      reply.error.code === '42501' ? 'FORBIDDEN' : 'INTERNAL_ERROR',
    );
  return reply.data;
}
async function savedItems(s: Services, revisionId: string) {
  const read = (page: number) =>
    s.client
      .from('quotation_items')
      .select(
        'id,organization_id,revision_id,snapshot,description,area_snapshot,optional',
        { count: 'exact' },
      )
      .eq('organization_id', s.org)
      .eq('revision_id', revisionId)
      .order('sort_order')
      .order('id')
      .range(page * 1000, (page + 1) * 1000 - 1);
  const first = await read(0);
  const rows = checked(first);
  if (
    !rows ||
    !Number.isSafeInteger(first.count) ||
    first.count! < 0 ||
    first.count! > 5000 ||
    rows.length !== Math.min(first.count!, 1000)
  )
    throw new DomainError('VALIDATION_FAILED');
  const items = [...rows];
  const pages = Math.ceil(first.count! / 1000);
  if (pages > 1) {
    const rest = await Promise.all(
      Array.from({ length: pages - 1 }, (_, index) => read(index + 1)),
    );
    for (let index = 0; index < rest.length; index++) {
      const result = rest[index]!;
      const next = checked(result);
      if (
        !next ||
        result.count !== first.count ||
        next.length !== Math.min(1000, first.count! - (index + 1) * 1000)
      )
        throw new DomainError('VALIDATION_FAILED');
      items.push(...next);
    }
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (item.organization_id !== s.org || item.revision_id !== revisionId)
      throw new DomainError('FORBIDDEN');
    if (!idSchema.safeParse(item.id).success || seen.has(item.id))
      throw new DomainError('VALIDATION_FAILED');
    seen.add(item.id);
  }
  return items;
}

/** Exact saved revision data. Reading never applies pricing, creates a revision,
 * changes Final, or writes default workflow/terms back to the company. */
export async function loadQuotationStudio(
  id: string,
): Promise<QuotationStudioWorkspace | null> {
  idSchema.parse(id);
  const s = await commercialServices('quotation.view', 'quotation', true);
  const before = await activeOrganization();
  const access = rights(s.allowed);
  if (
    !before ||
    before.organizationId !== s.org ||
    before.userId !== s.context.userId ||
    !access.view
  )
    throw new DomainError('FORBIDDEN');
  const revision = checked<
    Database['public']['Tables']['quotation_revisions']['Row']
  >(
    await s.client
      .from('quotation_revisions')
      .select('*')
      .eq('organization_id', s.org)
      .eq('id', id)
      .maybeSingle(),
  );
  if (!revision) return null;
  if (
    revision.id !== id ||
    revision.organization_id !== s.org ||
    !idSchema.safeParse(revision.quotation_id).success ||
    !idSchema.safeParse(revision.project_id).success ||
    !Number.isSafeInteger(revision.version) ||
    revision.version < 1 ||
    !['draft', 'issued', 'superseded', 'cancelled'].includes(revision.status)
  )
    throw new DomainError('FORBIDDEN');
  const [rootReply, projectReply, items, organization, user, allIndustries] =
    await Promise.all([
      s.client
        .from('quotations')
        .select('id,organization_id,quotation_number,status')
        .eq('organization_id', s.org)
        .eq('id', revision.quotation_id)
        .maybeSingle(),
      s.client
        .from('projects')
        .select('id,organization_id,industry_id,branch_id,is_sales_prospect')
        .eq('organization_id', s.org)
        .eq('id', revision.project_id)
        .maybeSingle(),
      savedItems(s, id),
      s.repository.organization(s.org),
      s.authorization.requireAuthenticatedUser(),
      s.repository.industries(),
    ]);
  const root = checked(rootReply);
  const project = checked(projectReply);
  if (!root || !project) return null;
  if (!organization) throw new DomainError('INTERNAL_ERROR');
  if (
    root.id !== revision.quotation_id ||
    root.organization_id !== s.org ||
    project.id !== revision.project_id ||
    project.organization_id !== s.org ||
    organization.id !== s.org ||
    user.id !== before.userId
  )
    throw new DomainError('FORBIDDEN');
  const header = documentHeaderSchema.parse(revision.document_snapshot);
  const industry = allIndustries.find((row) => row.id === project.industry_id);
  const industryKey = industry?.key ?? 'construction';
  const editable =
    revision.status === 'draft' && root.status !== 'cancelled' && access.edit;
  const canPrice =
    editable &&
    access.overrideRate &&
    access.pricing &&
    revision.currency === 'INR';
  const canUseIndustryPackages =
    editable && industryKey !== 'construction' && access.pricing;
  const quotationActions = {
    customBrand: canPrice && industryKey === 'construction',
    interiorLine:
      editable && access.overrideRate && industryKey !== 'construction',
    interiorPackage: canUseIndustryPackages && access.overrideRate,
  };
  const [companyPayments, rates, packages, industryPackages, contractHandoff] =
    await Promise.all([
      s.client.rpc(
        'organization_industry_workflow_read' as never,
        { p_org: s.org, p_industry: industryKey } as never,
      ),
      canPrice
        ? createConstructionRatesRepository(s.client).list(s.org)
        : Promise.resolve([]),
      canPrice
        ? createConstructionPackagesRepository(s.client).list(s.org)
        : Promise.resolve([]),
      canUseIndustryPackages
        ? createQuotationPackagesRepository(s.client).list(s.org)
        : Promise.resolve([]),
      revision.status === 'issued'
        ? loadContractHandoff(revision.id)
        : Promise.resolve(null),
    ]);
  const saved = items.map((item) => {
    const snap = lineSnapshotSchema.parse(item.snapshot);
    const sft = parseSftEstimate(item.description);
    return {
      id: item.id,
      name: snap.name,
      description: sft
        ? `${sft.totalAreaSqft} sq ft · ${sft.rows.length} work areas · floor-wise SFT`
        : item.description,
      quantity: snap.quantity,
      unit: snap.unit.label,
      rate: snap.display_rate,
      amount: snap.final_amount,
      optional: item.optional,
    };
  });
  const existingSft =
    items.map((row) => parseSftEstimate(row.description)).find(Boolean) ?? null;
  const existingCustomQuote =
    items.map((row) => parseCustomBrandQuote(row.description)).find(Boolean) ??
    null;
  // The exact official renderer receives this already scoped, complete snapshot.
  // Construction has no iframe; non-construction must have a saved local preview.
  const previewHtml =
    industryKey === 'construction'
      ? null
      : (await renderQuotationSnapshot(revision, root.quotation_number, items))
          .html;
  const totals = revision.totals;
  const total =
    totals &&
    typeof totals === 'object' &&
    !Array.isArray(totals) &&
    typeof totals.final_amount === 'string'
      ? totals.final_amount
      : '0';
  const [after, current, latestReply, currentRootReply] = await Promise.all([
    activeOrganization(),
    s.authorization.requirePermission(s.org, 'quotation.view', {
      moduleKey: 'quotation',
    }),
    s.client
      .from('quotation_revisions')
      .select('id,organization_id,quotation_id,project_id,version,status')
      .eq('organization_id', s.org)
      .eq('id', id)
      .maybeSingle(),
    s.client
      .from('quotations')
      .select('id,organization_id,status')
      .eq('organization_id', s.org)
      .eq('id', root.id)
      .maybeSingle(),
  ]);
  const latest = checked(latestReply);
  const currentRoot = checked(currentRootReply);
  const fresh = rights((permission, moduleKey) =>
    canAccess(current, { organizationId: s.org, permission, moduleKey }),
  );
  if (
    !after ||
    after.userId !== before.userId ||
    after.organizationId !== s.org ||
    current.userId !== before.userId ||
    current.organizationId !== s.org ||
    JSON.stringify(fresh) !== JSON.stringify(access) ||
    !latest ||
    latest.id !== id ||
    latest.organization_id !== s.org ||
    latest.quotation_id !== revision.quotation_id ||
    latest.project_id !== revision.project_id ||
    !currentRoot ||
    currentRoot.id !== root.id ||
    currentRoot.organization_id !== s.org
  )
    throw new DomainError('FORBIDDEN');
  if (
    latest.version !== revision.version ||
    latest.status !== revision.status ||
    currentRoot.status !== root.status
  )
    throw new DomainError('CONFLICT');
  if (contractHandoff) {
    const scope = contractHandoff.scope;
    if (
      scope.userId !== before.userId ||
      scope.organizationId !== s.org ||
      scope.revisionId !== id ||
      scope.quotationId !== revision.quotation_id ||
      scope.projectId !== revision.project_id ||
      scope.revisionVersion !== revision.version ||
      !current.entitlements.includes('projects') ||
      scope.permissions.view !==
        canAccess(current, {
          organizationId: s.org,
          permission: 'contract.view',
          moduleKey: 'billing',
        }) ||
      scope.permissions.create !==
        canAccess(current, {
          organizationId: s.org,
          permission: 'contract.create',
          moduleKey: 'billing',
        })
    )
      throw new DomainError('FORBIDDEN');
  }
  const data: QuotationStudioData = {
    organizationId: s.org,
    revisionId: id,
    quotationId: revision.quotation_id,
    revisionVersion: revision.version,
    revisionStatus: revision.status as QuotationStudioData['revisionStatus'],
    permissions: {
      view: true,
      edit: editable,
      price: canPrice,
      share: revision.status !== 'draft' && access.share,
      create: access.create,
      discount: access.discount,
    },
    quotationActions,
    quoteNumber: root.quotation_number,
    revisionNumber: revision.revision_number,
    currency: revision.currency,
    industryKey,
    industryName: industry?.name ?? 'Project',
    header,
    lines: saved,
    total,
    previewHtml,
    conditions: {
      revision_id: id,
      version: revision.version,
      terms: revision.terms,
      valid_until: revision.valid_until,
      customer_notes: revision.customer_notes,
      internal_notes: revision.internal_notes,
      discount: revision.discount,
    },
    existingSft,
    existingCustomQuote,
    rates,
    packages,
    industryPackages,
    companyPayments: checked(companyPayments),
    projectId: revision.project_id,
    isSalesProspect: project.is_sales_prospect,
    contractHandoff,
  };
  return {
    organizationId: s.org,
    userId: before.userId,
    shell: {
      companyName: organization.name,
      accountLabel: (user.email ?? 'Account').split('@')[0] || 'Account',
      accountEmail: user.email ?? '',
      planLabel: 'Business workspace',
      navigation: [],
      search: '',
      currentHref: '/dashboard/quotations',
      dashboardBrand: true,
      notificationsEnabled: false,
      searchAction: '/dashboard/quotations',
      searchPlaceholder: 'Search quotations...',
    },
    data,
  };
}
