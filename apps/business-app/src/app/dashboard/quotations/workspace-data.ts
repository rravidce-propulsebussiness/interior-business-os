import 'server-only';
import { currencyValue } from './quote-money';
import {
  commercialSearchResultSchema,
  searchSchema,
} from '@business-os/core/commercial';
import { commercialServices } from '../commercial/service';
import { filterSharedQuotations } from './sharing-filter';
export async function loadQuotations({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; status?: string }>;
}) {
  const p = await searchParams;
  const viewStatus = p.status === 'shared' ? 'shared' : '';
  const filter = searchSchema.parse({
    query: p.q ?? '',
    page: Math.min(10000, Math.max(1, Number.parseInt(p.page || '1', 10) || 1)),
    status: viewStatus === 'shared' ? 'issued' : viewStatus,
    parent_id: null,
  });
  const s = await commercialServices('quotation.view', 'quotation', true);
  const [result, organization, user] = await Promise.all([
    s.commercial.search(
      s.org,
      'quotations',
      filter.query,
      filter.page,
      filter.status,
    ),
    s.repository.organization(s.org),
    s.authorization.requireAuthenticatedUser(),
  ]);
  if (!organization) throw new Error('Company workspace unavailable');
  const parsed = commercialSearchResultSchema.safeParse(result);
  if (!parsed.success) {
    console.error('[quotations:list] Core search schema error', {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
      })),
    });
    throw new Error('Quotation search returned invalid data');
  }
  const data = parsed.data;
  // Superseded and cancelled revisions remain in history, not the everyday list.
  const rows = data.rows.filter(
    (row) => row.status === 'draft' || row.status === 'issued',
  );

  // The commercial search returns revisions. Show a single latest revision per
  // quotation in the list, not a second customer/CRN list with repeated cards.
  // Keep every revision in the existing quotation detail/studio screens.
  const revisionIds = rows.map((row) => row.id);
  const { data: revisionLinks } = revisionIds.length
    ? await s.client
        .from('quotation_revisions')
        .select('id,quotation_id,version,project_id,created_at')
        .eq('organization_id', s.org)
        .in('id', revisionIds)
    : { data: [] };
  const revisions = new Map((revisionLinks ?? []).map((row) => [row.id, row]));
  const projectIds = [
    ...new Set((revisionLinks ?? []).map((row) => row.project_id)),
  ];
  const quotationIds = [
    ...new Set((revisionLinks ?? []).map((row) => row.quotation_id)),
  ];
  const { data: quoteDates } = quotationIds.length
    ? await s.client
        .from('quotations')
        .select('id,created_at')
        .eq('organization_id', s.org)
        .in('id', quotationIds)
    : { data: [] };
  const quoteCreatedAt = new Map(
    (quoteDates ?? []).map((row) => [row.id, row.created_at]),
  );
  const sharedLookup = s.client.rpc.bind(s.client) as unknown as (
    name: string,
    args: { p_organization_id: string; p_revision_ids: string[] },
  ) => Promise<{ data: unknown; error: unknown }>;
  const industryPromise = s.repository.industries().catch((error: unknown) => {
    console.error('[quotations:list] Industry metadata unavailable', error);
    return [] as Awaited<ReturnType<typeof s.repository.industries>>;
  });
  const [
    { data: projectIndustries },
    industryList,
    countResponse,
    shareResponse,
  ] = await Promise.all([
    projectIds.length
      ? s.client
          .from('projects')
          .select('id,industry_id,customer_id')
          .eq('organization_id', s.org)
          .in('id', projectIds)
      : Promise.resolve({ data: [] }),
    industryPromise,
    s.client
      .from('quotations')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', s.org)
      .neq('status', 'cancelled'),
    revisionIds.length
      ? sharedLookup('quotation_shared_revisions', {
          p_organization_id: s.org,
          p_revision_ids: revisionIds,
        })
      : Promise.resolve({ data: [], error: null }),
  ]);
  const sharingAvailable =
    !shareResponse.error &&
    Array.isArray(shareResponse.data) &&
    shareResponse.data.every((id) => typeof id === 'string');
  if (!sharingAvailable)
    console.error(
      '[quotations:list] Sharing metadata unavailable',
      shareResponse.error,
    );
  const sharedIds = new Set<string>(
    Array.isArray(shareResponse.data)
      ? shareResponse.data.filter((id): id is string => typeof id === 'string')
      : [],
  );
  const projectById = new Map(
    (projectIndustries ?? []).map((row) => [row.id, row]),
  );
  const industryById = new Map(
    industryList.map((industry) => [industry.id, industry.name]),
  );

  type QuotationRow = (typeof rows)[number];
  const latestByQuote = new Map<string, QuotationRow>();
  for (const row of rows) {
    const parentId = revisions.get(row.id)?.quotation_id ?? row.id;
    const current = latestByQuote.get(parentId);
    if (!current || (row.revision_number ?? 0) > (current.revision_number ?? 0))
      latestByQuote.set(parentId, row);
  }
  const quotes = filterSharedQuotations(
    [...latestByQuote.values()],
    viewStatus === 'shared',
    sharingAvailable,
    sharedIds,
  );
  const canCreate = s.allowed('quotation.create', 'quotation');
  const canEdit = s.allowed('quotation.edit', 'quotation');
  const canRemove = s.allowed('quotation.delete', 'quotation');
  const values = quotes
    .filter((row) => sharedIds.has(row.id))
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const hasMore = filter.page * 25 < data.total;
  const cards = [
    {
      label: 'Total Quotations',
      value:
        countResponse.error || countResponse.count === null
          ? '—'
          : countResponse.count.toLocaleString('en-IN'),
      note: 'Company quotations',
      icon: '▤',
      tone: 'orange',
    },
    {
      label: 'Clients Quoted',
      value: new Set(
        quotes.flatMap((row) => {
          const revision = revisions.get(row.id);
          const customerId = revision
            ? projectById.get(revision.project_id)?.customer_id
            : null;
          return customerId ? [customerId] : [];
        }),
      ).size.toLocaleString('en-IN'),
      note: 'On this page',
      icon: '♙',
      tone: 'purple',
    },
    {
      label: 'Shared',
      value: sharingAvailable
        ? quotes
            .filter((row) => sharedIds.has(row.id))
            .length.toLocaleString('en-IN')
        : '—',
      note: 'On this page',
      icon: '➤',
      tone: 'green',
    },
    {
      label: 'Shared Value',
      value: sharingAvailable
        ? currencyValue(organization.default_currency || 'INR', String(values))
        : '—',
      note: 'Shared quotations on this page',
      icon: '₹',
      tone: 'blue',
    },
  ];

  const quoteItem = (row: QuotationRow) => {
    const revision = revisions.get(row.id);
    const project = revision ? projectById.get(revision.project_id) : undefined;
    const industry = project?.industry_id
      ? industryById.get(project.industry_id)
      : null;
    // Use the same premium, saved quotation HTML as Leads for every View action.
    // Download/View PDF remain the real customer PDF route, with one renderer.
    const preview = '/dashboard/quotations/' + row.id + '/preview';
    const editor = '/dashboard/quotations/' + row.id + '/studio';
    return {
      row,
      revision,
      customerId: project?.customer_id ?? 'quote:' + row.id,
      industry: industry || 'Not specified',
      // Latest quotation means newly CREATED quotation, not an old quote
      // whose revision was recently changed.
      createdAt: revision
        ? (quoteCreatedAt.get(revision.quotation_id) ?? revision.created_at)
        : null,
      preview,
      editor,
      shared: sharedIds.has(row.id),
    };
  };
  const visible = quotes.map(quoteItem);
  // One mobile customer card can contain multiple independent quote options.
  // Group by canonical customer ID; matching names do not imply identical people.
  type VisibleQuote = (typeof visible)[number];
  const customerGroups = new Map<
    string,
    {
      id: string;
      name: string;
      quotes: VisibleQuote[];
    }
  >();
  for (const quote of visible) {
    const group = customerGroups.get(quote.customerId);
    if (group) group.quotes.push(quote);
    else
      customerGroups.set(quote.customerId, {
        id: quote.customerId,
        name: quote.row.customer_name || 'Customer',
        quotes: [quote],
      });
  }
  // A single Final choice per canonical customer, including quotations on
  // different projects. If no one chose one, the newest active quote is Final.
  const validCustomerIds = [...customerGroups.keys()].filter((id) =>
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(id),
  );
  const { data: finalChoices, error: finalChoiceError } =
    validCustomerIds.length
      ? await s.client.rpc('quotation_final_choices', {
          p_org: s.org,
          p_customer_ids: validCustomerIds,
        })
      : { data: {}, error: null };
  if (finalChoiceError)
    console.error(
      '[quotations:list] Final selection lookup unavailable',
      finalChoiceError,
    );
  const manualChoices = validCustomerIds.length
    ? await s.client.rpc(
        'quotation_final_marked' as never,
        {
          p_org: s.org,
          p_customer_ids: validCustomerIds,
        } as never,
      )
    : { data: {}, error: null };
  if (manualChoices.error)
    console.error(
      '[quotations:list] Manually pinned Final lookup unavailable',
      manualChoices.error,
    );
  const manualByCustomer =
    manualChoices.data &&
    typeof manualChoices.data === 'object' &&
    !Array.isArray(manualChoices.data)
      ? (manualChoices.data as Record<string, unknown>)
      : {};

  const finalByCustomer = new Map<string, string>(
    finalChoices &&
      typeof finalChoices === 'object' &&
      !Array.isArray(finalChoices)
      ? Object.entries(finalChoices).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        )
      : [],
  );
  // Final is also checked in the database on submission.
  // Hide changing the project's final quotation from other staff.
  const finalCandidateIds = [
    ...new Set(
      visible
        .map((row) => row.revision?.quotation_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ].slice(0, 100);
  const finalPermissions = finalCandidateIds.length
    ? await s.client.rpc(
        'quotation_final_eligible' as never,
        {
          p_org: s.org,
          p_quotation_ids: finalCandidateIds,
        } as never,
      )
    : { data: {}, error: null };
  if (finalPermissions.error)
    console.error(
      '[quotations:list] Final eligibility lookup unavailable',
      finalPermissions.error,
    );
  const finalStatusAvailable =
    !finalChoiceError && !manualChoices.error && !finalPermissions.error;
  const finalEligibility =
    finalPermissions.data &&
    typeof finalPermissions.data === 'object' &&
    !Array.isArray(finalPermissions.data)
      ? (finalPermissions.data as Record<string, unknown>)
      : {};
  const mobileCustomers = [...customerGroups.values()]
    .map((group) => ({
      ...group,
      quotes: group.quotes.sort(
        (a, b) =>
          (finalStatusAvailable
            ? Number(
                b.revision?.quotation_id === finalByCustomer.get(group.id),
              ) -
              Number(a.revision?.quotation_id === finalByCustomer.get(group.id))
            : 0) ||
          (b.createdAt ?? '').localeCompare(a.createdAt ?? '') ||
          (b.row.quotation_number ?? '').localeCompare(
            a.row.quotation_number ?? '',
          ) ||
          b.row.id.localeCompare(a.row.id),
      ),
    }))
    .sort(
      (a, b) =>
        (b.quotes[0]?.createdAt ?? '').localeCompare(
          a.quotes[0]?.createdAt ?? '',
        ) || a.name.localeCompare(b.name),
    );

  return {
    organization: {
      name: organization.name,
      default_currency: organization.default_currency,
    },
    accountEmail: user.email ?? '',
    props: {
      filter,
      viewStatus,
      cards,
      canCreate,
      canEdit,
      canRemove,
      hasMore,
      mobileCustomers,
      quotes,
      revisionEntries: [...revisions],
      finalEntries: [...finalByCustomer],
      finalEligibility,
      finalStatusAvailable,
      manualByCustomer,
      sharingAvailable,
    },
  };
}
