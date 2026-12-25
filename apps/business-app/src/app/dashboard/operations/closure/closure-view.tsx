import { Fragment } from 'react';
import Link from 'next/link';
import { record, records, text } from '../../execution/presentation';
import { OperationsHeader } from '../view-header';
import { Panel, PremiumIcon, StatusPill, humanize } from '../../premium-page';
/** Same completion review for the website and saved phone workspace. */
export function ClosureView({
  project,
  report,
  savedSnapshot = false,
}: {
  project: string;
  report: Record<string, unknown>;
  savedSnapshot?: boolean;
}) {
  const gates = record(report.readiness);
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
      {savedSnapshot && (
        <p className="bos-note">
          Last synchronized readiness. Verify the current gates before approving
          handover.
        </p>
      )}
      <Panel
        title="Readiness"
        description="Checks recorded for project completion."
      >
        <ul className="bos-gates">
          {Object.entries(gates).map(([key, value]) => (
            <li key={key}>
              <span
                className={`bos-icon-tile bos-icon-sm bos-tone-${value === true ? 'green' : 'amber'}`}
              >
                <PremiumIcon
                  name={value === true ? 'check' : 'clock'}
                  size={16}
                />
              </span>
              <strong>{humanize(key)}</strong>
              <StatusPill tone={value === true ? 'success' : 'warning'}>
                {value === true
                  ? 'Satisfied'
                  : value === false
                    ? 'Pending'
                    : 'Not verified'}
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
            <dd>{report[key] == null ? 'Not available' : text(report[key])}</dd>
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
