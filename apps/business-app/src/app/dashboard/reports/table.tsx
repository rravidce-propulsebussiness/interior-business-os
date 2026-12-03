import { StatusPill, humanize, statusTone } from '../premium-page';

export function displayValue(value: unknown): string {
  return value === null || value === undefined
    ? '—'
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
}
export const reportKindLabels: Record<string, string> = {
  crm: 'CRM',
  sales: 'Sales',
  billing: 'Billing',
  receivables: 'Receivables',
  projects: 'Projects',
  procurement: 'Procurement',
  inventory: 'Inventory',
  execution: 'Execution',
  snags: 'Snags',
  handover: 'Handover',
  cost: 'Cost',
  subcontractors: 'Subcontractors',
};
export function reportKindLabel(kind: string) {
  return reportKindLabels[kind] ?? humanize(kind);
}
export function ReportBreakdown({ rows }: { rows: Record<string, unknown>[] }) {
  const stages = rows.filter((row) => row.dimension === 'Lead stage');
  const maximum = Math.max(1, ...stages.map((row) => Number(row.count)));
  return (
    <>
      {stages.length > 0 && (
        <figure className="bos-meter-card">
          <figcaption>Lead pipeline by current stage</figcaption>
          {stages.map((row) => (
            <div key={String(row.label)} className="bos-meter-row">
              <span>{String(row.label)}</span>
              <meter
                min={0}
                max={maximum}
                value={Number(row.count)}
                aria-label={`${row.label}: ${row.count} leads`}
              />
              <strong>{String(row.count)}</strong>
            </div>
          ))}
        </figure>
      )}
      <ReportTable rows={rows} />
    </>
  );
}
function cellValue(column: string, value: unknown) {
  if (
    column === 'status' &&
    value !== null &&
    value !== undefined &&
    value !== ''
  )
    return <StatusPill tone={statusTone(value)}>{humanize(value)}</StatusPill>;
  return displayValue(value);
}
export function ReportTable({ rows }: { rows: Record<string, unknown>[] }) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter(
    (key) =>
      ![
        'id',
        'project_id',
        'customer_id',
        'assignee_id',
        'industry_id',
      ].includes(key) &&
      rows.some(
        (row) => row[key] !== null && row[key] !== undefined && row[key] !== '',
      ),
  );
  if (!rows.length)
    return <p className="bos-table-empty">No records match these filters.</p>;
  return (
    <div className="bos-table-card">
      <div className="bos-table-wrap">
        <table className="bos-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column.replaceAll('_', ' ')}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={String(row.id ?? index)}>
                {columns.map((column) => (
                  <td
                    key={column}
                    className={
                      typeof row[column] === 'number' ? 'bos-num' : undefined
                    }
                  >
                    {cellValue(column, row[column])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
