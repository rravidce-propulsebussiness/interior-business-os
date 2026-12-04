import { operationsServices } from '../service';
import { text } from '../../execution/presentation';
import { SiteForm } from '../site-form';
import { OperationsHeader } from '../view-header';
import { EmptyState, Pager, Panel } from '../../premium-page';
export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; page?: string }>;
}) {
  const { project, page } = await searchParams,
    s = await operationsServices('inventory.view', true),
    result = await s.operations.balances(project, Number(page) || 1);
  const consume = Boolean(project) && s.allowed('inventory.consume');
  return (
    <section className="bos-stack">
      <OperationsHeader
        project={project}
        icon="box"
        title="Usable stock"
        description="Available quantities by location and material."
      />
      <Panel
        title="Stock lots"
        description={`${result.total} stock lots`}
        flush
      >
        {result.rows.length ? (
          <div className="bos-table-wrap">
            <table className="bos-table">
              <thead>
                <tr>
                  {['Location', 'Material', 'Unit', 'Available'].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                  {consume && <th>Site action</th>}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={`${text(row.location_id)}:${text(row.lot_id)}`}>
                    <td>{text(row.location)}</td>
                    <td>
                      <span className="bos-row-title">
                        {text(row.material)}
                      </span>
                    </td>
                    <td>{text(row.unit)}</td>
                    <td>{text(row.available)}</td>
                    {consume && project && (
                      <td>
                        <details>
                          <summary>Record usage</summary>
                          <SiteForm
                            kind="stock"
                            project={project}
                            location={text(row.location_id)}
                            lot={text(row.lot_id)}
                          />
                        </details>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="box"
            title="No usable stock movements recorded."
            description="Stock lots appear here once materials are recorded in a store or on site."
          />
        )}
      </Panel>
      <Pager
        label="Pagination"
        summary={`${result.total} stock lots`}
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
