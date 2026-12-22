/* eslint-disable @next/next/no-html-link-for-pages -- Shared finance navigation. */
import Link from 'next/link';
import { OwnerIcon } from '../owner-shell';
import { OwnerMobileNav } from '../owner-mobile-nav';
import type { GstFilingDocument } from '@business-os/database/gst-templates';
import type { loadFinanceOverview } from './workspace-data';
type Tab = 'invoices' | 'payments' | 'expenses' | 'gst' | 'salaries';
type Period = 'month' | 'quarter' | 'year' | 'all';
const tabs: {
  id: Tab;
  label: string;
  icon: 'billing' | 'expenses' | 'reports' | 'team';
}[] = [
  { id: 'invoices', label: 'Invoices', icon: 'billing' },
  { id: 'payments', label: 'Payments', icon: 'billing' },
  { id: 'expenses', label: 'Expenses', icon: 'expenses' },
  { id: 'gst', label: 'GST', icon: 'reports' },
  { id: 'salaries', label: 'Salaries', icon: 'team' },
];
const money = (value: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);
const fmtDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      }).format(date);
};
function tabUrl(tab: Tab, period: Period, q = '') {
  const params = new URLSearchParams({ tab });
  if (period !== 'all') params.set('period', period);
  if (q) params.set('q', q);
  return '/dashboard/finance?' + params.toString();
}
function Metric({
  title,
  value,
  detail,
  icon,
}: {
  title: string;
  value: string;
  detail: string;
  icon: 'billing' | 'expenses' | 'reports' | 'team';
}) {
  return (
    <article className="fw-metric">
      <span className="fw-metric-icon">
        <OwnerIcon name={icon} size={23} />
      </span>
      <div>
        <span>{title}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </article>
  );
}
function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="fw-empty">
      <OwnerIcon name="billing" size={24} />
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}
type Coverage = { from: string; to: string };
function GstInline({
  coverage,
  from,
  to,
  rows,
  invalid,
}: {
  from: string;
  to: string;
  rows: { sales: GstFilingDocument[]; purchases: GstFilingDocument[] } | null;
  invalid: boolean;
  coverage?: Coverage | undefined;
}) {
  const total = (
    list: GstFilingDocument[],
    key: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'total',
  ) => list.reduce((sum, item) => sum + Number(item[key]), 0);
  const link = (
    kind: 'sales_invoice' | 'purchase_bill',
    format: 'summary' | 'items',
  ) =>
    '/dashboard/billing/gst-reports/export?' +
    new URLSearchParams({ from, to, kind, format }).toString();
  const sales = rows?.sales ?? [];
  const purchases = rows?.purchases ?? [];
  const eligibleItc = purchases
    .filter(
      (item) =>
        item.itcEligibility === 'eligible' && item.gstr2bStatus === 'matched',
    )
    .reduce((sum, item) => sum + item.cgst + item.sgst + item.igst, 0);
  return (
    <section className="fw-panel fw-gst-panel" aria-label="GST reports">
      <div className="fw-panel-head">
        <div>
          <h2>GST reports & reconciliation</h2>
          <p>
            Review sales, purchases and matched input credit here. Use the
            compliance center for GSTR-1 JSON and GSTR-2B import.
          </p>
        </div>
      </div>
      <form className="fw-gst-period" action="/dashboard/finance" method="get">
        <input type="hidden" name="tab" value="gst" />
        <label>
          From
          <input type="date" name="from" defaultValue={from} required />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={to} required />
        </label>
        <button type="submit">Apply dates</button>
      </form>
      {coverage && (
        <p className="fw-muted">
          Saved on this phone from {coverage.from} through {coverage.to}. CSV
          files are draft workpapers.
        </p>
      )}
      {invalid ? (
        <p role="alert" className="fw-muted">
          Choose valid dates in order, up to 366 days apart.
        </p>
      ) : rows === null ? (
        <p role="alert" className="fw-muted">
          {coverage
            ? 'Choose dates within the saved range or connect and refresh GST.'
            : 'GST reports could not be loaded. Please try again later.'}
        </p>
      ) : (
        <>
          <div className="fw-gst-stats">
            <div>
              <span>Issued sales invoices</span>
              <strong>{sales.length}</strong>
            </div>
            <div>
              <span>Output GST</span>
              <strong>
                {money(
                  total(sales, 'cgst') +
                    total(sales, 'sgst') +
                    total(sales, 'igst'),
                )}
              </strong>
            </div>
            <div>
              <span>Matched eligible ITC</span>
              <strong>{money(eligibleItc)}</strong>
            </div>
          </div>
          <div className="fw-gst-registers">
            <article>
              <h3>Sales GST register</h3>
              <p>
                Taxable sales: <strong>{money(total(sales, 'taxable'))}</strong>
              </p>
              <a className="fw-primary" href={link('sales_invoice', 'summary')}>
                Download sales CSV
              </a>
              <a
                className="fw-gst-secondary"
                href={link('sales_invoice', 'items')}
              >
                HSN/SAC details
              </a>
            </article>
            <article>
              <h3>Purchase reconciliation</h3>
              <p>
                Recorded purchases:{' '}
                <strong>{money(total(purchases, 'total'))}</strong>
              </p>
              <a className="fw-primary" href={link('purchase_bill', 'summary')}>
                Download purchase CSV
              </a>
              <a
                className="fw-gst-secondary"
                href={link('purchase_bill', 'items')}
              >
                Purchase items
              </a>
            </article>
          </div>
        </>
      )}
      <p className="fw-footnote">
        <Link href="/dashboard/billing/gst-reports">
          Open GST compliance center
        </Link>{' '}
        to prepare the upload JSON and reconcile GSTR-2B. Final filing remains
        on GSTN.
      </p>
    </section>
  );
}
function RegisterFilters({
  tab,
  period,
  q,
}: {
  tab: 'invoices' | 'expenses';
  period: Period;
  q: string;
}) {
  return (
    <div className="fw-toolbar">
      <form action="/dashboard/finance" className="fw-search">
        <input type="hidden" name="tab" value={tab} />
        <input type="hidden" name="period" value={period} />
        <OwnerIcon name="search" size={16} />
        <input
          type="search"
          name="q"
          defaultValue={q ?? ''}
          maxLength={80}
          placeholder={
            tab === 'expenses'
              ? 'Search bills, suppliers or orders…'
              : 'Search invoices or clients…'
          }
          aria-label={
            tab === 'expenses' ? 'Search expenses' : 'Search invoices'
          }
        />
        <button>Search</button>
      </form>
      <form action="/dashboard/finance" className="fw-period">
        <input name="tab" type="hidden" value={tab} />
        <select
          name="period"
          defaultValue={period}
          aria-label={
            tab === 'expenses' ? 'Bill date range' : 'Invoice date range'
          }
        >
          <option value="all">All dates</option>
          <option value="month">This month</option>
          <option value="quarter">Last 3 months</option>
          <option value="year">Last 12 months</option>
        </select>
        {q && <input type="hidden" name="q" value={q} />}
        <button>Apply</button>
      </form>
    </div>
  );
}
type Model = NonNullable<
  Awaited<ReturnType<typeof loadFinanceOverview>>['props']
>;
export function FinanceOverview({
  gstCoverage,
  canCreate,
  canPayments,
  canMarketplace,
  bottomNav,
  headlineAction,
  tab,
  period,
  q,
  invoiceRows,
  gstFrom,
  gstTo,
  gstInvalid,
  gstReports,
  issuedTotal,
  recordedTotal,
  billCount,
  paidTotal,
  expenseRows,
  acceptedOrders,
  payments,
  salary,
}: Model & {
  gstCoverage?: Coverage | undefined;
  payments?: React.ReactNode;
  salary?: React.ReactNode;
}) {
  return (
    <main className="fw-page" id="main-content" tabIndex={-1}>
      <div className="fw-crumb">
        <Link href="/dashboard">Dashboard</Link>
        <span>/</span>
        <strong>Finance</strong>
      </div>
      <header className="fw-heading">
        <div>
          <h1>Finance</h1>
          <p>
            Invoices, customer payments, expenses, GST and salaries in one
            workspace.
          </p>
        </div>
        {headlineAction && canCreate && (
          <a className="fw-primary" href={headlineAction.href}>
            ＋ {headlineAction.label}
          </a>
        )}
      </header>
      <nav className="fw-tabs" aria-label="Finance sections">
        {tabs.map((t) => (
          <Link
            href={tabUrl(t.id, period)}
            key={t.id}
            aria-current={tab === t.id ? 'page' : undefined}
            className={tab === t.id ? 'fw-tab-active' : ''}
          >
            <OwnerIcon name={t.icon} size={17} />
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'invoices' && (
        <>
          <div className="fw-metrics">
            <Metric
              title="Total invoiced"
              value={money(issuedTotal)}
              detail="Issued invoices in selected period"
              icon="billing"
            />
            <Metric
              title="Paid"
              value="—"
              detail="Reconcile recorded customer receipts"
              icon="reports"
            />
            <Metric
              title="Payment Pending"
              value="—"
              detail="Available after receipts are allocated"
              icon="expenses"
            />
            <Metric
              title="Invoices"
              value={String(invoiceRows.length)}
              detail="Sales invoices and project advance proformas"
              icon="billing"
            />
          </div>
          <div className="fw-register">
            <RegisterFilters tab={tab} period={period} q={q} />
            <div className="fw-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Invoice No.</th>
                    <th>Client</th>
                    <th>Date</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {invoiceRows.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.number}</strong>
                      </td>
                      <td>{d.partyName}</td>
                      <td>{fmtDate(d.date)}</td>
                      <td className="fw-money">{money(Number(d.total))}</td>
                      <td>
                        <span className={'fw-status fw-' + d.status}>
                          {d.detail}
                        </span>
                      </td>
                      <td>
                        <Link href={d.href}>
                          {d.partyName.startsWith('Project advance')
                            ? 'PDF →'
                            : 'View →'}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="fw-mobile-rows">
              {invoiceRows.map((d) => (
                <Link key={d.id} className="fw-mobile-row" href={d.href}>
                  <span>
                    <strong>{d.number}</strong>
                    <small>
                      {d.partyName} · {fmtDate(d.date)}
                    </small>
                  </span>
                  <span>
                    <strong>{money(Number(d.total))}</strong>
                    <small>{d.detail} ›</small>
                  </span>
                </Link>
              ))}
            </div>
            {!invoiceRows.length && (
              <Empty
                title="No sales invoices"
                detail="Create an invoice or change your search filters."
              />
            )}
            <p className="fw-footnote">
              Sales invoices and project advance proformas appear in one
              register. Proformas are payment requests, not GST invoices or
              proof of payment. Only verified receipt allocations determine what
              has actually been received.
            </p>
          </div>
        </>
      )}
      {tab === 'payments' &&
        (canPayments ? (
          payments
        ) : (
          <section className="fw-panel">
            <p className="fw-muted">
              Payment viewing access is required for this tab.
            </p>
          </section>
        ))}
      {tab === 'expenses' && (
        <>
          <div className="fw-metrics">
            <Metric
              title="Supplier bills"
              value={money(recordedTotal)}
              detail="Recorded bills (not proof of payment)"
              icon="expenses"
            />
            <Metric
              title="Marketplace orders"
              value={String(acceptedOrders.length)}
              detail="Accepted orders imported automatically"
              icon="billing"
            />
            <Metric
              title="Site labour paid"
              value={canPayments ? money(paidTotal) : '—'}
              detail="From the existing labour register this month"
              icon="reports"
            />
            <Metric
              title="Bills"
              value={String(billCount)}
              detail="Company purchase documents"
              icon="expenses"
            />
          </div>
          <div className="fw-panel">
            <div className="fw-panel-head">
              <div>
                <h2>Expenses & supplier bills</h2>
                <p>
                  Marketplace purchases appear automatically. Add outside
                  supplier bills once.
                </p>
              </div>
              {canCreate && (
                <a href="/dashboard/billing/new?kind=purchase_bill">
                  ＋ Add outside purchase
                </a>
              )}
            </div>
            <RegisterFilters tab={tab} period={period} q={q} />
            <div className="fw-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Reference</th>
                    <th>Date</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {expenseRows.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.partyName}</strong>
                      </td>
                      <td>{d.number ?? 'Draft'}</td>
                      <td>{fmtDate(d.date)}</td>
                      <td>{money(Number(d.total))}</td>
                      <td>
                        <span className={'fw-status fw-' + d.status}>
                          {d.status === 'recorded' ? 'Recorded' : 'Draft'}
                        </span>
                      </td>
                      <td>
                        <Link href={'/dashboard/billing/' + d.id}>View →</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="fw-mobile-rows">
              {expenseRows.map((d) => (
                <Link
                  className="fw-mobile-row"
                  href={'/dashboard/billing/' + d.id}
                  key={d.id}
                >
                  <span>
                    <strong>{d.partyName}</strong>
                    <small>
                      {d.number ?? 'Draft'} · {fmtDate(d.date)}
                    </small>
                  </span>
                  <span>
                    <strong>{money(Number(d.total))}</strong>
                    <small>{d.status}</small>
                  </span>
                </Link>
              ))}
            </div>
            {!expenseRows.length && (
              <Empty
                title="No supplier bills yet"
                detail="Record an outside purchase, or review marketplace orders below."
              />
            )}
          </div>
          {canMarketplace && (
            <section className="fw-panel">
              <div className="fw-panel-head">
                <div>
                  <h2>Marketplace purchases</h2>
                  <p>
                    Linked live to accepted orders. An order is not a recorded
                    invoice or payment.
                  </p>
                </div>
                <Link href="/dashboard/marketplace/orders">View orders →</Link>
              </div>
              {acceptedOrders.length ? (
                <div className="fw-order-list">
                  {acceptedOrders.map((o) => (
                    <div className="fw-order" key={o.id}>
                      <span>
                        <strong>{o.productName}</strong>
                        <small>
                          {o.sellerName} · {o.quantity} units ·{' '}
                          {fmtDate(o.createdAt)}
                        </small>
                      </span>
                      <span>
                        <strong>{money(Number(o.total))}</strong>
                        <small>
                          Accepted marketplace order · verify supplier bill
                          separately
                        </small>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="fw-muted">
                  No accepted marketplace orders match your search.
                </p>
              )}
            </section>
          )}
          {canPayments && (
            <section className="fw-panel">
              <div className="fw-panel-head">
                <div>
                  <h2>Project labour expenses</h2>
                  <p>
                    Single source: project work and labour-payment records.
                    Never enter the same payment twice.
                  </p>
                </div>
                <Link href="/dashboard/billing/labour">
                  View labour ledger →
                </Link>
              </div>
              <p className="fw-muted">
                Site wages and curing/security-related labour are managed from
                Projects; this is a read-only finance summary.
              </p>
            </section>
          )}
        </>
      )}
      {tab === 'gst' && (
        <GstInline
          coverage={gstCoverage}
          from={gstFrom}
          to={gstTo}
          rows={gstReports}
          invalid={gstInvalid}
        />
      )}
      {tab === 'salaries' && salary}
      <OwnerMobileNav navigation={bottomNav} currentHref="/dashboard/finance" />
    </main>
  );
}
