import { EmptyState, Pager, Panel } from '../premium-page';
import type { OperationStockContext } from './operation-stock-types';
import { OperationStockUsage } from './operation-stock-usage';
import { OperationsHeader } from './view-header';

/** Public balance rows contain quantities, never a lot's private cost basis. */
export type StockBalanceRow = {
  location_id: string;
  lot_id: string;
  location: string;
  material: string;
  unit: string;
  available: string;
  variant_id?: string | null;
};
export type StockBalanceResult = {
  rows: StockBalanceRow[];
  total: number;
  page: number;
};
export type StockBalancesViewProps = {
  project?: string | undefined;
  result: StockBalanceResult;
  canConsume: boolean;
  stockWorkspace?: OperationStockContext | null | undefined;
};

/** The balance read and its optional project authoring source stay independent. */
export function StockBalancesView({
  project,
  result,
  canConsume,
  stockWorkspace,
}: StockBalancesViewProps) {
  const consume = Boolean(project) && canConsume;
  return (
    <section className="bos-stack" aria-label="Stock balances">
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
                  {['Location', 'Material', 'Unit', 'Available'].map((key) => (
                    <th key={key}>{key}</th>
                  ))}
                  {consume && <th>Site action</th>}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={`${row.location_id}:${row.lot_id}`}>
                    <td>{row.location}</td>
                    <td>
                      <span className="bos-row-title">{row.material}</span>
                    </td>
                    <td>{row.unit}</td>
                    <td>{row.available}</td>
                    {consume && project && (
                      <td>
                        <details>
                          <summary>Record usage</summary>
                          <OperationStockUsage
                            project={project}
                            lot={row.lot_id}
                            location={row.location_id}
                            stockWorkspace={stockWorkspace}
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
          result.page < 10000 && result.page * 25 < result.total
            ? `?page=${result.page + 1}${project ? `&project=${project}` : ''}`
            : undefined
        }
      />
    </section>
  );
}
