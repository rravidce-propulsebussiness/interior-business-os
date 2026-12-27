import { OwnerIcon } from '../owner-shell';
import type { WorkspaceData } from './project-v2-data';
import { pretty, shortDate, stringValue } from './project-format';
import {
  SiteReportForm,
  SiteMediaForm,
  QualityForm,
  ReviewCheck,
} from './project-v2-forms';
type SiteData = {
  project: { id: string };
  site: Pick<
    NonNullable<WorkspaceData['site']>,
    'stage' | 'role' | 'reports' | 'checks'
  > | null;
};
export function Status({ value }: { value: string }) {
  return (
    <span
      className={
        'pv2-status ' +
        (value === 'delayed'
          ? 'delayed'
          : [
                'active',
                'ongoing',
                'paid',
                'passed',
                'approved',
                'received',
                'completed',
                'signed',
                'handed_over',
              ].includes(value)
            ? 'good'
            : [
                  'pending',
                  'in_progress',
                  'requested',
                  'submitted',
                  'ordered',
                ].includes(value)
              ? 'warn'
              : 'neutral')
      }
    >
      {value === 'delayed' ? 'Delayed' : pretty(value) || 'Not recorded'}
    </span>
  );
}
export function Title({
  title,
  action,
}: {
  title: string;
  /** Kept for callers; explanatory subtitles are no longer shown. */
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="pv2-section-header">
      <div>
        <h2>{title}</h2>
      </div>
      {action}
    </header>
  );
}
export function Blank({
  title,
  action,
}: {
  title: string;
  /** Kept for callers; explanatory subtitles are no longer shown. */
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="pv2-blank">
      <OwnerIcon name="projects" size={28} />
      <h3>{title}</h3>
      {action}
    </div>
  );
}
export function DataTable({
  head,
  children,
}: {
  head: string[];
  children: React.ReactNode;
}) {
  return (
    <div className="pv2-table-scroll">
      <table className="pv2-table">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export function FieldDate({ value }: { value: unknown }) {
  return <time>{shortDate(value)}</time>;
}
export function Execution({
  d,
  photos,
}: {
  d: SiteData;
  photos?: React.ReactNode;
}) {
  const rows = d.site?.reports ?? [];
  return (
    <div className="pv2-content">
      <section className="pv2-panel">
        <Title
          title="Execution Updates"
          detail="Photos, reports, labour counts and progress are recorded repeatedly"
          action={
            <span className="pv2-label">{rows.length} recorded updates</span>
          }
        />
        {rows.length ? (
          <div className="pv2-execution-list">
            {rows.map((row) => (
              <article className="pv2-execution" key={row.id}>
                <div>
                  <strong>{stringValue(row.completed_work)}</strong>
                  <Status value="recorded" />
                </div>
                <small>
                  {shortDate(row.report_date)} · {stringValue(row.worker_count)}{' '}
                  workers
                </small>
                <p>Tomorrow: {stringValue(row.tomorrow_plan)}</p>
                {Boolean(row.blockers) && (
                  <small>Blockers: {stringValue(row.blockers)}</small>
                )}
              </article>
            ))}
          </div>
        ) : (
          <Blank
            title="No daily execution reports"
            detail="When work starts, site engineers can record daily updates here."
          />
        )}
        <div id="site-photos">{photos}</div>
        {d.site?.stage === 'execution' &&
          ['manager', 'site_engineer'].includes(d.site.role) && (
            <details className="pv2-edit-drawer">
              <summary>＋ Add Work Update</summary>
              <SiteReportForm id={d.project.id} />
            </details>
          )}
        {d.site?.stage === 'execution' && (
          <details className="pv2-edit-drawer">
            <summary>＋ Upload Work Photos</summary>
            <SiteMediaForm id={d.project.id} />
          </details>
        )}
      </section>
    </div>
  );
}
export function Checks({ d }: { d: SiteData }) {
  const checks = d.site?.checks ?? [];
  return (
    <div className="pv2-content">
      <section className="pv2-panel">
        <Title
          title="Checks & Quality"
          detail="Repeated structural checks, passes, failed checks and re-inspections"
        />
        {checks.length ? (
          <DataTable head={['Inspection', 'Date', 'Status', 'Action']}>
            {checks.map((c) => (
              <tr key={c.id}>
                <td>
                  <strong>{stringValue(c.title)}</strong>
                  <small>{stringValue(c.notes)}</small>
                </td>
                <td>
                  <FieldDate value={c.due_date || c.created_at} />
                </td>
                <td>
                  <Status value={stringValue(c.status)} />
                </td>
                <td>
                  {d.site?.stage === 'execution' &&
                    ['manager', 'quality_inspector', 'site_engineer'].includes(
                      d.site.role,
                    ) &&
                    stringValue(c.status) !== 'passed' && (
                      <ReviewCheck id={d.project.id} checkId={c.id} />
                    )}
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No checks yet"
            detail="Record inspections and follow up until each check passes."
          />
        )}
        {d.site?.stage === 'execution' &&
          ['manager', 'quality_inspector', 'site_engineer'].includes(
            d.site.role,
          ) && (
            <details className="pv2-edit-drawer">
              <summary>＋ Add Check</summary>
              <QualityForm id={d.project.id} />
            </details>
          )}
      </section>
    </div>
  );
}
