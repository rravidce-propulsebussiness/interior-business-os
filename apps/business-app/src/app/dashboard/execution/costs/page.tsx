import { executionServices } from '../service';
import { record, records, text } from '../presentation';
import Link from 'next/link';
import { operationsServices } from '../../operations/service';
import { EmptyState, PageHeader, Panel, PremiumIcon } from '../../premium-page';

const crumbs = (project?: string) => [
  { label: 'Dashboard', href: '/dashboard' },
  {
    label: 'Project execution',
    href: `/dashboard/operations${project ? `?project=${project}` : ''}`,
  },
  { label: 'Cost summary' },
];

export default async function Costs({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const q = await searchParams,
    s = await executionServices('cost_report.view', true);
  if (!q.project)
    return (
      <main
        id="main-content"
        className="erp-page bos-page bos-page-narrow bos-scope"
      >
        <PageHeader
          crumbs={crumbs()}
          icon="calculator"
          eyebrow="Project execution"
          title="Cost Summary"
          description="Internal planning and purchasing costs for one project."
        />
        <div className="bos-panel">
          <EmptyState
            icon="building"
            title="Select a project first."
            description="Select a project to view its internal cost summary."
            action={
              <Link
                className="bos-btn bos-btn-primary"
                href="/dashboard/projects"
              >
                <PremiumIcon name="arrow" size={16} />
                Projects
              </Link>
            }
          />
        </div>
      </main>
    );
  const report = await s.execution.costs(q.project);
  const operational = s.allowed('cost.execution.view')
    ? await (
        await operationsServices('cost.execution.view')
      ).operations.costs(q.project)
    : null;
  const metric = (title: string, value: unknown, currency: string) => (
    <div>
      <dt>{title}</dt>
      <dd>
        {value === null || value === undefined
          ? 'Not estimated'
          : `${currency} ${text(value)}`}
      </dd>
    </div>
  );
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="erp-page bos-page bos-scope"
    >
      <PageHeader
        crumbs={crumbs(q.project)}
        icon="calculator"
        eyebrow="Project execution"
        title="Project Cost Summary"
        description="Planning estimates, purchase commitments and accepted receipts. These figures are not final profits or accounting costs."
        actions={
          <Link
            className="bos-btn bos-btn-secondary"
            href={`/dashboard/operations?project=${q.project}`}
          >
            <PremiumIcon name="back" size={16} />
            Execution summary
          </Link>
        }
      />
      {operational && (
        <Panel
          title="Recorded site and subcontract work"
          description={text(operational.basis)}
        >
          <div className="bos-stack">
            {records(operational.rows).map((row) => (
              <dl className="bos-metrics" key={text(row.currency)}>
                {metric(
                  'Consumed material cost',
                  row.consumed_material_cost,
                  text(row.currency),
                )}
                {metric(
                  'Subcontractor committed cost',
                  row.subcontractor_committed_cost,
                  text(row.currency),
                )}
                {metric(
                  'Certified work cost',
                  row.certified_work_cost,
                  text(row.currency),
                )}
              </dl>
            ))}
            {!records(operational.rows).length && (
              <p className="bos-table-empty">
                No site or subcontract costs recorded yet.
              </p>
            )}
          </div>
        </Panel>
      )}
      {records(report.contracts).map((contract) => {
        const currency = text(contract.currency),
          commercial = record(contract.commercial),
          breakdown = record(contract.estimated_by_kind);
        return (
          <Panel
            key={text(contract.contract_id)}
            title={text(contract.contract_number)}
            description={`Contract costs in ${currency}`}
          >
            <div className="bos-stack">
              <dl className="bos-metrics">
                {contract.commercial && (
                  <>
                    {metric(
                      'Original commercial value',
                      commercial.original_value,
                      currency,
                    )}
                    {metric(
                      'Approved changes',
                      commercial.approved_changes,
                      currency,
                    )}
                    {metric(
                      'Current contract value',
                      commercial.current_value,
                      currency,
                    )}
                  </>
                )}
                {metric(
                  'Estimated execution cost',
                  contract.estimated_cost,
                  currency,
                )}
                {metric(
                  'Material estimate',
                  contract.estimated_cost == null
                    ? null
                    : (breakdown.material ?? '0'),
                  currency,
                )}
                {metric(
                  'Labour estimate',
                  contract.estimated_cost == null
                    ? null
                    : (breakdown.labour ?? '0'),
                  currency,
                )}
                {metric(
                  'Committed — issued PO value',
                  contract.committed_cost,
                  currency,
                )}
                {metric(
                  'Received — accepted quantity value',
                  contract.accepted_received_cost,
                  currency,
                )}
                {contract.commercial &&
                  metric(
                    'Estimated contribution',
                    commercial.estimated_contribution,
                    currency,
                  )}
              </dl>
              {!contract.commercial && (
                <p className="bos-note">
                  <PremiumIcon name="info" size={16} />
                  Commercial values require contract access and Billing
                  entitlement.
                </p>
              )}
            </div>
          </Panel>
        );
      })}
      {!records(report.contracts).length && (
        <div className="bos-panel">
          <EmptyState
            icon="calculator"
            title="No contract costs yet."
            description="Costs appear here once the project has a contract."
          />
        </div>
      )}
      <p className="bos-help">{text(report.cost_basis)}</p>
    </main>
  );
}
