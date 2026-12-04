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
  humanize,
} from '../../premium-page';
export default async function MaterialReport({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; area?: string; page?: string }>;
}) {
  const q = await searchParams,
    s = await operationsServices('inventory.view', true);
  if (!q.project) return <ProjectRequired view="Material usage" />;
  const report = await s.operations.materials(
      q.project,
      q.area,
      Number(q.page) || 1,
    ),
    areas = await s.operations.options('project_areas', q.project);
  const columns = [
    'material',
    'unit',
    'estimated',
    'planned_waste',
    'planned_purchase',
    'purchased',
    'ordered',
    'received',
    'accepted',
    'issued',
    'consumed',
    'returned',
    'scrapped',
    'damaged',
    'at_store',
    'at_site',
    'variance',
    'shortage',
    'potential_surplus',
  ];
  const areaQuery = q.area ? `&area=${q.area}` : '';
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={q.project}
        icon="box"
        title="Material usage and availability"
        description="Estimated, purchased and used quantities for this project."
        actions={
          <nav className="bos-inline-actions" aria-label="Material actions">
            <Link
              className="bos-btn bos-btn-secondary"
              href={`/dashboard/operations?project=${q.project}`}
            >
              <PremiumIcon name="back" size={16} />
              Execution summary
            </Link>
            {s.allowed('purchase_requisition.create') && (
              <Link
                className="bos-btn bos-btn-primary"
                href={`/dashboard/execution/purchase_requisitions/new?project=${q.project}`}
              >
                <PremiumIcon name="plus" size={16} />
                Create purchase requisition from approved estimate
              </Link>
            )}
          </nav>
        }
      />
      <form className="bos-toolbar">
        <input type="hidden" name="project" value={q.project} />
        <label className="bos-field">
          Area
          <select name="area" defaultValue={q.area ?? ''}>
            <option value="">All areas</option>
            {areas.rows.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <button className="bos-btn bos-btn-secondary" type="submit">
          <PremiumIcon name="filter" size={16} />
          Apply
        </button>
      </form>
      <Panel
        title="Materials"
        description={`${report.total} material/unit combinations`}
        flush
      >
        {report.rows.length ? (
          <div className="bos-table-wrap">
            <table className="bos-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c} className="whitespace-nowrap">
                      {humanize(c)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={`${text(r.variant_id)}:${text(r.unit)}`}>
                    {columns.map((c) => (
                      <td key={c} className="whitespace-nowrap">
                        {c === 'material' ? (
                          <span className="bos-row-title">{text(r[c])}</span>
                        ) : (
                          text(r[c])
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
            icon="box"
            title="No materials yet."
            description="Materials for this project appear here once they are estimated, ordered or recorded."
          />
        )}
      </Panel>
      <p className="bos-note">
        <PremiumIcon name="info" size={16} />
        Quantities use purchase units. Purchased is issued PO commitment. Area
        filters affect estimate and recorded usage; procurement and stock remain
        project totals. Store quantities follow project receipt lots and are not
        reservations.
      </p>
      <Pager
        label="Material pages"
        summary={`${report.total} material/unit combinations`}
        previousHref={
          report.page > 1
            ? `?project=${q.project}&page=${report.page - 1}${areaQuery}`
            : undefined
        }
        nextHref={
          report.page * 25 < report.total
            ? `?project=${q.project}&page=${report.page + 1}${areaQuery}`
            : undefined
        }
      />
    </section>
  );
}
