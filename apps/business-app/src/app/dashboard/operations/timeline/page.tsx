import { operationsServices } from '../service';
import { text } from '../../execution/presentation';
import { ProjectRequired } from '../project-required';
import { OperationsHeader } from '../view-header';
import {
  EmptyState,
  Pager,
  Panel,
  PremiumIcon,
  formatStamp,
  humanize,
} from '../../premium-page';
export default async function Timeline({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const { project, page } = await searchParams,
    s = await operationsServices('execution.view', true);
  if (!project) return <ProjectRequired view="The project timeline" />;
  const report = await s.operations.timeline(project, Number(page) || 1);
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={project}
        icon="history"
        title="Project timeline"
        description="Recorded execution events for this project."
      />
      <Panel
        title="Events"
        description={`${report.total} visible events`}
        flush
      >
        {report.rows.length ? (
          <ol className="bos-list">
            {report.rows.map((row) => (
              <li className="bos-row" key={text(row.id)}>
                <div className="bos-row-main">
                  <span className="bos-icon-tile bos-icon-sm bos-tone-orange">
                    <PremiumIcon name="history" size={17} />
                  </span>
                  <div>
                    <strong className="bos-row-title">
                      {humanize(row.action)}
                    </strong>
                    <div className="bos-row-meta">
                      <span>{humanize(row.entity_type)}</span>
                      <time dateTime={text(row.created_at)}>
                        {formatStamp(row.created_at)}
                      </time>
                      <span>Actor {text(row.actor_user_id)}</span>
                    </div>
                  </div>
                </div>
                {row.note ? (
                  <p className="bos-row-detail whitespace-pre-wrap">
                    {text(row.note)}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            icon="history"
            title="No events yet."
            description="Events appear here as the team records work on this project."
          />
        )}
      </Panel>
      <Pager
        label="Timeline pages"
        summary={`${report.total} visible events`}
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
