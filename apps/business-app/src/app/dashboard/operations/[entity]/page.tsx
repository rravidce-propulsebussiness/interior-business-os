import Link from 'next/link';
import { notFound } from 'next/navigation';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { canUseOperations } from '../access';
import { createOperationsRepository } from '@business-os/database/operations';
import { operationsEntitySchema } from '@business-os/core/operations';
import { text } from '../../execution/presentation';
import { SiteForm } from '../site-form';
import { operationDefinitions } from '@business-os/core/operations-command';
import {
  EmptyState,
  PageHeader,
  Pager,
  Panel,
  PremiumIcon,
  StatusPill,
  humanize,
  statusTone,
} from '../../premium-page';
export default async function OperationsList({
  params,
  searchParams,
}: {
  params: Promise<{ entity: string }>;
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const { entity } = await params,
    { project, page } = await searchParams;
  const parsed = operationsEntitySchema.safeParse(entity);
  if (!parsed.success) notFound();

  // Keep the active membership check server-side, then let the tenant-scoped
  // operations_search RPC make the authoritative permission/entitlement
  // decision. This avoids a false-negative UI preflight turning every record
  // list into the generic app error page; the RPC and table RLS still protect
  // the rows and reject callers without access.
  const { client } = await pageServices();
  const context = await activeOrganization();
  if (!context) notFound();
  const allowed = (permission: string) => canUseOperations(context, permission);
  const operations = createOperationsRepository(client, context.organizationId);
  const result = await operations.search(
    parsed.data,
    project &&
      ![
        'inventory_locations',
        'inventory_lots',
        'inventory_lot_costs',
        'inventory_counts',
        'vendor_execution_profiles',
        'inspection_templates',
        'handover_templates',
      ].includes(parsed.data)
      ? { project_id: project }
      : {},
    Number(page) || 1,
  );
  const columns = [
    'status',
    'completion_percentage',
    'quantity',
    'unit',
    'kind',
    'planned_end',
    'priority',
  ].filter((k) => result.rows.some((r) => r[k] != null));
  const projectQuery = project ? `?project=${project}` : '';
  const title = humanize(entity);
  const createActions = Object.entries(operationDefinitions).filter(
    ([, d]) =>
      d.entity === entity &&
      !d.fields.some((f) => f.key === 'id') &&
      allowed(d.permission),
  );
  return (
    <section className="bos-stack">
      <PageHeader
        crumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          {
            label: 'Project execution',
            href: `/dashboard/operations${projectQuery}`,
          },
          { label: title },
        ]}
        icon="layers"
        eyebrow="Project execution"
        title={title}
        description={
          project
            ? 'Records for the selected project.'
            : 'Records across your company projects.'
        }
        actions={
          createActions.length > 0 && (
            <nav
              className="bos-inline-actions"
              aria-label="Create or record actions"
            >
              {createActions.map(([action, d], index) => (
                <Link
                  className={`bos-btn ${
                    index === 0 ? 'bos-btn-primary' : 'bos-btn-secondary'
                  } capitalize`}
                  key={action}
                  href={`/dashboard/operations/command/${action}${projectQuery}`}
                >
                  <PremiumIcon name="plus" size={16} />
                  {d.label}
                </Link>
              ))}
            </nav>
          )
        }
      />
      <Panel title="Records" description={`${result.total} records`} flush>
        {result.rows.length ? (
          <div className="bos-table-wrap">
            <table className="bos-table">
              <thead>
                <tr>
                  <th>Record</th>
                  {columns.map((k) => (
                    <th key={k}>{humanize(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={text(row.id)}>
                    <td>
                      <Link
                        className="bos-row-title"
                        href={`/dashboard/operations/${entity}/${text(row.id)}`}
                      >
                        {text(
                          row.name ||
                            row.title ||
                            row.number ||
                            row.plan_number ||
                            row.request_number,
                        ) || 'Record'}
                      </Link>
                    </td>
                    {columns.map((k) => (
                      <td key={k}>
                        {k === 'status' ? (
                          <StatusPill tone={statusTone(row[k])}>
                            {humanize(row[k])}
                          </StatusPill>
                        ) : (
                          text(row[k]).replaceAll('_', ' ')
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="inbox"
            title="No records yet."
            description={
              createActions.length
                ? 'Use the buttons above to add the first one.'
                : 'Records appear here once they are added to a project.'
            }
          />
        )}
      </Panel>
      {entity === 'project_snags' && project && allowed('snag.create') && (
        <details className="bos-add">
          <summary>
            <PremiumIcon name="plus" size={16} />
            Create snag
          </summary>
          <SiteForm kind="snag" project={project} />
        </details>
      )}
      <Pager
        label="Pagination"
        summary={`${result.total} records`}
        previousHref={
          result.page > 1
            ? `?page=${result.page - 1}${project ? `&project=${project}` : ''}`
            : undefined
        }
        nextHref={
          result.page * 25 < result.total
            ? `?page=${result.page + 1}${project ? `&project=${project}` : ''}`
            : undefined
        }
      />
    </section>
  );
}
