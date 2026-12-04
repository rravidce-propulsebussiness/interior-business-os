import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  executionEntitySchema,
  executionPermissions,
} from '@business-os/core/execution';
import { executionServices } from '../service';
import {
  procurementCrumbs,
  procurementTabs,
  RecordTable,
  titles,
} from '../presentation';
import { configurationEntities, configurationPermission } from '../forms';
import { legacyBoqDestination } from '../legacy-boq-routes';
import {
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  SegmentedNav,
  humanize,
} from '../../premium-page';
export default async function ExecutionList({
  params,
  searchParams,
}: {
  params: Promise<{ entity: string }>;
  searchParams: Promise<{
    page?: string;
    query?: string;
    project?: string;
    status?: string;
    variant_id?: string;
  }>;
}) {
  const { entity: raw } = await params,
    parsed = executionEntitySchema.safeParse(raw);
  if (!parsed.success) notFound();
  const entity = parsed.data;
  const legacyDestination = legacyBoqDestination(entity);
  if (legacyDestination) redirect(legacyDestination);
  const q = await searchParams,
    s = await executionServices(executionPermissions[entity], true),
    page = Math.max(1, Number(q.page) || 1);
  const projectScoped =
    /^(execution_estimate_revisions|purchase_requisitions|rfqs|vendor_quotes|purchase_orders|goods_receipts)$/.test(
      entity,
    );
  const data = await s.execution.search(
    entity,
    {
      ...(q.query ? { query: q.query } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.variant_id ? { variant_id: q.variant_id } : {}),
      ...(q.project && projectScoped ? { project_id: q.project } : {}),
    },
    page,
  );
  const configure =
    (configurationEntities as readonly string[]).includes(entity) &&
    s.allowed(configurationPermission(entity));
  const recordCost =
    entity === 'material_cost_revisions' && s.allowed('material_cost.manage');
  const title = titles[entity] ?? humanize(entity);
  const materialsArea = entity.startsWith('material');
  const tabs = (procurementTabs as readonly string[]).includes(entity)
    ? procurementTabs.filter((e) => s.allowed(executionPermissions[e]))
    : [];
  const projectQuery = q.project ? `?project=${q.project}` : '';
  const pageHref = (target: number) =>
    `?${new URLSearchParams({ ...q, page: String(target) } as Record<string, string>)}`;
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="erp-page bos-page bos-scope"
    >
      <PageHeader
        crumbs={
          materialsArea
            ? [
                { label: 'Dashboard', href: '/dashboard' },
                { label: 'BOQ & Estimating', href: '/dashboard/execution/boq' },
                { label: title },
              ]
            : procurementCrumbs({ label: title })
        }
        icon={materialsArea ? 'box' : entity === 'vendors' ? 'store' : 'cart'}
        eyebrow={materialsArea ? 'Materials' : 'Procurement'}
        title={title}
        description={
          q.project && projectScoped
            ? 'Records for the selected project.'
            : 'Records across your company projects.'
        }
        actions={
          (configure || recordCost) && (
            <nav className="bos-inline-actions" aria-label="Create actions">
              {configure && (
                <Link
                  className="bos-btn bos-btn-primary"
                  href={`/dashboard/execution/${entity}/new`}
                >
                  <PremiumIcon name="plus" size={16} />
                  Create {titles[entity]?.toLowerCase()}
                </Link>
              )}
              {recordCost && (
                <Link
                  className="bos-btn bos-btn-primary"
                  href={`/dashboard/execution/${entity}/new`}
                >
                  <PremiumIcon name="plus" size={16} />
                  Record cost revision
                </Link>
              )}
            </nav>
          )
        }
      />
      {tabs.length > 1 && (
        <SegmentedNav
          label="Procurement records"
          fit={false}
          items={tabs.map((e) => ({
            href: `/dashboard/execution/${e}${
              q.project && e !== 'vendors' ? projectQuery : ''
            }`,
            label: titles[e] ?? humanize(e),
            current: e === entity,
          }))}
        />
      )}
      <form className="bos-toolbar" role="search">
        {q.variant_id && (
          <input type="hidden" name="variant_id" value={q.variant_id} />
        )}
        <label className="bos-field">
          Search
          <input name="query" defaultValue={q.query} />
        </label>
        <label className="bos-field">
          Status
          <input name="status" defaultValue={q.status} />
        </label>
        {q.project && <input type="hidden" name="project" value={q.project} />}
        <button className="bos-btn bos-btn-secondary" type="submit">
          <PremiumIcon name="filter" size={16} />
          Filter
        </button>
      </form>
      {entity === 'materials' && (
        <nav className="bos-link-list" aria-label="Material settings">
          {(
            [
              'material_categories',
              'material_variants',
              'material_unit_conversions',
              'material_cost_revisions',
            ] as const
          )
            .filter((e) => s.allowed(executionPermissions[e]))
            .map((e) => (
              <Link
                className="bos-link-chip"
                key={e}
                href={`/dashboard/execution/${e}`}
              >
                {titles[e]}
              </Link>
            ))}
        </nav>
      )}
      <Panel title="Records" description={`${data.total} records`} flush>
        <RecordTable
          rows={data.rows}
          entity={entity}
          columns={[
            'status',
            'code',
            'revision_number',
            'quantity',
            'unit',
            'unit_cost',
            'currency',
            'valid_from',
            'valid_until',
            'source_reference',
            'total',
          ]}
        />
      </Panel>
      <Pager
        label="Pagination"
        summary={`${data.total} records · Page ${page}`}
        previousHref={page > 1 ? pageHref(page - 1) : undefined}
        nextHref={page * 25 < data.total ? pageHref(page + 1) : undefined}
      />
    </main>
  );
}
