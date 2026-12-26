import Link from 'next/link';
import {
  buyerRequests,
  requestStatuses,
  type BuyerRequest,
  type RequestFilters,
} from './request-list';
export function OrdersView({
  orders,
  updated = false,
  params = {},
  filterDraft,
}: {
  orders: BuyerRequest[];
  updated?: boolean;
  params?: RequestFilters;
  filterDraft?: { query: string; choice: string };
}) {
  const { q, status, rows, total, selected, href, page, last } = buyerRequests(
    orders,
    params,
  );
  return (
    <main id="main-content" className="dashboard-shell tenant-dashboard-v2">
      <header className="tenant-v2-topbar">
        <Link className="tenant-v2-brand" href="/dashboard/marketplace">
          <span className="tenant-v2-monogram">P</span>
          <span>
            <strong>Purchase requests</strong>
            <small>Company marketplace orders</small>
          </span>
        </Link>
        <Link className="premium-link-secondary" href="/dashboard/marketplace">
          ← Back to marketplace
        </Link>
      </header>
      <section className="tenant-v2-hero">
        <div>
          <p className="eyebrow">B2B sourcing</p>
          <h1>My purchase requests</h1>
          <p className="tenant-v2-lead">
            Track requests you sent to suppliers. Rates are preserved at the
            time of your request.
          </p>
        </div>
        <div className="tenant-v2-art" aria-hidden="true">
          <span>PO</span>
        </div>
      </section>
      {updated && (
        <p className="notice notice-success" role="status">
          Purchase request submitted. The seller can now review it.
        </p>
      )}
      <section className="tenant-v2-panel my-5">
        {params.order ? (
          <>
            <Link href={href(page)} className="premium-link-secondary">
              ← All requests
            </Link>
            {selected ? (
              <article className="mt-4" aria-label="Purchase request details">
                <p className="eyebrow">{selected.status}</p>
                <h2>{selected.productName}</h2>
                <p>Supplier: {selected.sellerName}</p>
                <p>Request ID: {selected.id}</p>
                {selected.createdAt &&
                  Number.isFinite(Date.parse(selected.createdAt)) && (
                    <p>
                      Requested on{' '}
                      {new Date(selected.createdAt).toLocaleDateString(
                        'en-IN',
                        { dateStyle: 'medium', timeZone: 'Asia/Kolkata' },
                      )}
                    </p>
                  )}
                <p>
                  Quantity: {selected.quantity} at {selected.currency}{' '}
                  {Number(selected.unitPrice).toLocaleString('en-IN')} each
                </p>
                <strong>
                  Request total: {selected.currency}{' '}
                  {Number(selected.total).toLocaleString('en-IN')}
                </strong>
              </article>
            ) : (
              <p role="alert">
                This request is unavailable in the current list.
              </p>
            )}
          </>
        ) : (
          <>
            <form
              method="get"
              action="/dashboard/marketplace/orders"
              className="flex flex-wrap gap-3 items-end mb-4"
            >
              <label className="grid gap-2 flex-1 min-w-40">
                Product, supplier or request ID
                <input
                  name="q"
                  type="search"
                  maxLength={80}
                  defaultValue={filterDraft?.query ?? q}
                  className="w-full rounded-lg border p-3 text-slate-900 bg-white"
                />
              </label>
              <label className="grid gap-2">
                Request status
                <select
                  name="status"
                  defaultValue={filterDraft?.choice ?? status}
                  className="rounded-lg border p-3 text-slate-900 bg-white"
                >
                  <option value="">All statuses</option>
                  {requestStatuses.map((s) => (
                    <option key={s} value={s}>
                      {s[0]?.toUpperCase()}
                      {s.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="premium-link">
                Find requests
              </button>
              {(q || status) && (
                <Link
                  className="premium-link-secondary"
                  href="/dashboard/marketplace/orders"
                >
                  Clear filters
                </Link>
              )}
            </form>
            {orders.length >= 100 && (
              <p className="muted">
                Showing matches from the latest 100 purchase requests.
              </p>
            )}
            <div className="flex items-center justify-between">
              <h2>Requests ({total})</h2>
              <Link
                href="/dashboard/marketplace"
                className="premium-link-secondary"
              >
                Browse products
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-3">Product</th>
                    <th className="p-3">Seller</th>
                    <th className="p-3">Qty</th>
                    <th className="p-3">Unit rate</th>
                    <th className="p-3">Total</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((order) => (
                    <tr className="border-t border-slate-600/30" key={order.id}>
                      <td className="p-3">
                        <Link className="underline" href={href(page, order.id)}>
                          {order.productName}
                        </Link>
                      </td>
                      <td className="p-3">{order.sellerName}</td>
                      <td className="p-3">{order.quantity}</td>
                      <td className="p-3">
                        {order.currency}{' '}
                        {Number(order.unitPrice).toLocaleString('en-IN')}
                      </td>
                      <td className="p-3">
                        {order.currency}{' '}
                        {Number(order.total).toLocaleString('en-IN')}
                      </td>
                      <td className="p-3">{order.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {last > 1 && (
              <nav
                aria-label="Purchase request pages"
                className="flex flex-wrap gap-3 items-center mt-4"
              >
                {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
                <span>
                  Page {page} of {last}
                </span>
                {page < last && <Link href={href(page + 1)}>Next</Link>}
              </nav>
            )}
            {orders.length > 0 && !total && (
              <p role="status">No requests match these filters.</p>
            )}
            {orders.length === 0 && (
              <p className="muted py-4">
                You have not requested any products yet.
              </p>
            )}
          </>
        )}
        <p className="muted mt-4 text-sm">
          An accepted request does not represent a completed payment or
          confirmed delivery. Final payment, tax, delivery and stock terms must
          be arranged with the seller.
        </p>
      </section>
    </main>
  );
}
