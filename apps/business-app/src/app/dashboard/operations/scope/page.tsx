import Link from 'next/link';
import { operationsServices } from '../service';
import { text } from '../../execution/presentation';
import { ProjectRequired } from '../project-required';
import { OperationsHeader } from '../view-header';
import {
  EmptyState,
  Pager,
  Panel,
  PremiumIcon,
  StatusPill,
  humanize,
  statusTone,
} from '../../premium-page';
export default async function Scope({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const { project, page } = await searchParams,
    s = await operationsServices('execution.view', true);
  if (!project) return <ProjectRequired view="Project scope" />;
  const report = await s.operations.scope(project, Number(page) || 1);
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={project}
        icon="layers"
        title="Approved scope and execution"
        description="Contracted scope for this project and its execution status."
        actions={
          <Link
            className="bos-btn bos-btn-primary"
            href={`/dashboard/execution?project=${project}`}
          >
            <PremiumIcon name="calculator" size={16} />
            Estimate and procure approved scope
          </Link>
        }
      />
      <Panel
        title="Scope items"
        description={`${report.total} scope items`}
        flush
      >
        {report.rows.length ? (
          <div className="bos-table-wrap">
            <table className="bos-table">
              <thead>
                <tr>
                  {[
                    'Contract',
                    'Source',
                    'Area',
                    'Scope',
                    'Execution status',
                  ].map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={`${text(r.contract_id)}:${text(r.source_id)}`}>
                    <td>{text(r.contract_number)}</td>
                    <td>{humanize(r.source_type)}</td>
                    <td>{text(r.area).replaceAll('_', ' ')}</td>
                    <td>
                      <span className="bos-row-title">{text(r.title)}</span>
                    </td>
                    <td>
                      {text(r.status) ? (
                        <StatusPill tone={statusTone(r.status)}>
                          {humanize(r.status)}
                        </StatusPill>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="layers"
            title="No approved scope yet."
            description="Approved contract scope for this project appears here."
          />
        )}
      </Panel>
      <p className="bos-note">
        <PremiumIcon name="info" size={16} />
        Removed scope awaits physical confirmation; purchased stock remains in
        inventory. New unestimated scope must pass through the existing estimate
        and procurement workflow.
      </p>
      <Pager
        label="Scope pages"
        summary={`${report.total} scope items`}
        previousHref={
          report.page > 1
            ? `?project=${project}&page=${report.page - 1}`
            : undefined
        }
        nextHref={
          report.page * 25 < report.total
            ? `?project=${project}&page=${report.page + 1}`
            : undefined
        }
      />
    </section>
  );
}
