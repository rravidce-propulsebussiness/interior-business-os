import { Fragment } from 'react';
import Link from 'next/link';
import { operationsServices } from '../service';
import { record, records, text } from '../../execution/presentation';
import { ProjectRequired } from '../project-required';
import { OperationsHeader } from '../view-header';
import { Panel, PremiumIcon, StatusPill, humanize } from '../../premium-page';
export default async function Closure({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const { project } = await searchParams,
    s = await operationsServices('execution.view', true);
  if (!project) return <ProjectRequired view="Project completion review" />;
  const report = await s.operations.closure(project),
    gates = record(report.readiness);
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={project}
        icon="checkCircle"
        title="Project completion review"
        description="Readiness checks and open items for this project."
        actions={
          <Link
            className="bos-btn bos-btn-secondary"
            href={`/dashboard/operations?project=${project}`}
          >
            <PremiumIcon name="back" size={16} />
            Back to execution
          </Link>
        }
      />
      <Panel
        title="Readiness"
        description="Checks recorded for project completion."
      >
        <ul className="bos-gates">
          {Object.entries(gates).map(([key, value]) => (
            <li key={key}>
              <span
                className={`bos-icon-tile bos-icon-sm bos-tone-${value ? 'green' : 'amber'}`}
              >
                <PremiumIcon name={value ? 'check' : 'clock'} size={16} />
              </span>
              <strong>{humanize(key)}</strong>
              <StatusPill tone={value ? 'success' : 'warning'}>
                {value ? 'Satisfied' : 'Pending'}
              </StatusPill>
            </li>
          ))}
        </ul>
      </Panel>
      <dl className="bos-metrics">
        {[
          'unfinished_tasks',
          'open_snags',
          'pending_inspections',
          'open_purchase_orders',
          'unposted_accepted_receipts',
          'approved_handovers',
        ].map((key) => (
          <div key={key}>
            <dt>{humanize(key)}</dt>
            <dd>
              {report[key] === null ? 'Permission required' : text(report[key])}
            </dd>
          </div>
        ))}
      </dl>
      {records(report.commercial).length > 0 && (
        <Panel
          title="Commercial position"
          description="Invoices and unbilled value by contract."
        >
          <dl className="bos-metrics">
            {records(report.commercial).map((c) => (
              <Fragment key={text(c.contract_number)}>
                <div>
                  <dt>{text(c.contract_number)} · Invoice outstanding</dt>
                  <dd>
                    {text(c.currency)} {text(c.invoice_outstanding)}
                  </dd>
                </div>
                <div>
                  <dt>{text(c.contract_number)} · Unbilled contract value</dt>
                  <dd>
                    {text(c.currency)} {text(c.unbilled_value)}
                  </dd>
                </div>
              </Fragment>
            ))}
          </dl>
        </Panel>
      )}
      <p className="bos-note">
        <PremiumIcon name="info" size={16} />
        Operational completion does not close financial records.
      </p>
    </section>
  );
}
