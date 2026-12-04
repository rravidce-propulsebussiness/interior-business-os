import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createGstTemplatesRepository } from '@business-os/database/gst-templates';
import {
  EmptyState,
  PremiumIcon,
  PremiumPage,
  StatCard,
  StatGrid,
} from '../../premium-page';

export const dynamic = 'force-dynamic';

const money = (value: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
    value,
  );

function currentMonthIndia() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '01';
  const year = get('year'),
    month = get('month');
  return {
    from: year + '-' + month + '-01',
    to: year + '-' + month + '-' + get('day'),
  };
}

export default async function GstReports({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const ctx = await activeOrganization();
  if (!ctx) {
    return (
      <PremiumPage narrow>
        <div className="bos-panel">
          <EmptyState
            icon="building"
            title="Select a company workspace"
            description="Select a company workspace before accessing GST reports."
            action={
              <Link href="/dashboard" className="bos-btn bos-btn-primary">
                Dashboard
              </Link>
            }
          />
        </div>
      </PremiumPage>
    );
  }
  const { authorization, client } = await pageServices();
  await authorization.requirePermission(ctx.organizationId, 'invoice.view');
  const { from: start, to: finish } = currentMonthIndia();
  const params = await searchParams;
  const from = params.from ?? start;
  const to = params.to ?? finish;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const invalid =
    !date.test(from) ||
    !date.test(to) ||
    Number.isNaN(Date.parse(from)) ||
    Number.isNaN(Date.parse(to)) ||
    new Date(from).toISOString().slice(0, 10) !== from ||
    new Date(to).toISOString().slice(0, 10) !== to ||
    from > to ||
    Number(new Date(to)) - Number(new Date(from)) > 366 * 86400000;
  const repo = createGstTemplatesRepository(client);
  let sales: Awaited<ReturnType<typeof repo.filingRows>> = [];
  let purchases: Awaited<ReturnType<typeof repo.filingRows>> = [];
  let issue = '';
  if (!invalid) {
    try {
      [sales, purchases] = await Promise.all([
        repo.filingRows(ctx.organizationId, from, to, 'sales_invoice'),
        repo.filingRows(ctx.organizationId, from, to, 'purchase_bill'),
      ]);
    } catch {
      issue =
        'Unable to load this period. For busy periods, select a shorter date range.';
    }
  }
  const qs = (
    kind: 'sales_invoice' | 'purchase_bill',
    format: 'summary' | 'items',
  ) =>
    '/dashboard/billing/gst-reports/export?' +
    new URLSearchParams({ from, to, kind, format }).toString();
  const total = (
    rows: typeof sales,
    key: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'total',
  ) => rows.reduce((sum, row) => sum + Number(row[key]), 0);
  const ready = !invalid && !issue;
  return (
    <PremiumPage>
      <nav aria-label="Breadcrumb" className="bos-crumbs">
        <ol>
          <li>
            <Link href="/dashboard/finance">Finance</Link>
          </li>
          <li>
            <Link href="/dashboard/finance?tab=gst">GST</Link>
          </li>
          <li>
            <span aria-current="page">Filing workpapers</span>
          </li>
        </ol>
      </nav>
      <header className="bos-hero">
        <span className="bos-eyebrow">India GST · Filing preparation</span>
        <div className="bos-hero-row">
          <div>
            <h1>GST filing workpapers</h1>
            <p>
              Export finalized sales and recorded supplier bills into consistent
              Excel-compatible CSVs. Your accountant can use these to prepare
              GSTR-1/3B summaries and compare purchases with GSTR-2B. This is
              not GSTN filing or automatic input tax-credit eligibility
              verification.
            </p>
          </div>
          <Link
            href="/dashboard/finance?tab=gst"
            className="bos-btn bos-btn-light"
          >
            <PremiumIcon name="back" size={16} />
            Back to Finance
          </Link>
        </div>
      </header>
      <form
        action="/dashboard/billing/gst-reports"
        method="get"
        className="bos-toolbar"
        aria-label="Filing period"
      >
        <label className="bos-field">
          From date
          <input name="from" required type="date" defaultValue={from} />
        </label>
        <label className="bos-field">
          Through date
          <input name="to" required type="date" defaultValue={to} />
        </label>
        <button type="submit" className="bos-btn bos-btn-primary">
          <PremiumIcon name="calendar" size={15} />
          Apply period
        </button>
      </form>
      {(invalid || issue) && (
        <p role="alert" className="bos-alert">
          {invalid
            ? 'Enter real dates in order, with a range of 366 days or less.'
            : issue}
        </p>
      )}
      {ready && (
        <>
          <section aria-label="GST report totals">
            <StatGrid>
              <StatCard
                icon="file"
                label="Issued sales invoices"
                value={String(sales.length)}
                hint="Sales register, final invoices only"
              />
              <StatCard
                icon="rupee"
                tone="burgundy"
                label="Output GST on sales"
                value={money(
                  total(sales, 'cgst') +
                    total(sales, 'sgst') +
                    total(sales, 'igst'),
                )}
                hint="Before adjustments or return reconciliation"
              />
              <StatCard
                icon="cart"
                tone="blue"
                label="Recorded purchase bills"
                value={String(purchases.length)}
                hint="Supplier bills for reconciliation"
              />
            </StatGrid>
          </section>
          <section className="bos-grid-2">
            <article className="bos-panel bos-register">
              <span className="bos-icon-tile bos-tone-orange">
                <PremiumIcon name="file" size={20} />
              </span>
              <h2>Sales filing register</h2>
              <p>
                Includes issuer/recipient GSTIN, invoice number, date, document
                type, place of supply, taxable value and IGST/CGST/SGST.
                Item-level export adds HSN/SAC, quantity and tax rate.
              </p>
              <p className="bos-register-total">
                Taxable sales <strong>{money(total(sales, 'taxable'))}</strong>
              </p>
              <div className="bos-register-actions">
                <a
                  href={qs('sales_invoice', 'summary')}
                  className="bos-btn bos-btn-primary"
                >
                  <PremiumIcon name="download" size={15} />
                  Download sales CSV
                </a>
                <a
                  href={qs('sales_invoice', 'items')}
                  className="bos-btn bos-btn-secondary"
                >
                  Download HSN/SAC lines
                </a>
              </div>
            </article>
            <article className="bos-panel bos-register">
              <span className="bos-icon-tile bos-tone-blue">
                <PremiumIcon name="cart" size={20} />
              </span>
              <h2>Purchase reconciliation register</h2>
              <p>
                Original supplier invoice numbers and GSTIN, invoice dates,
                taxable purchases and GST break-up. Compare against downloaded
                GSTR-2B before considering any input tax credit.
              </p>
              <p className="bos-register-total">
                Recorded purchases{' '}
                <strong>{money(total(purchases, 'total'))}</strong>
              </p>
              <div className="bos-register-actions">
                <a
                  href={qs('purchase_bill', 'summary')}
                  className="bos-btn bos-btn-primary"
                >
                  <PremiumIcon name="download" size={15} />
                  Download purchases CSV
                </a>
                <a
                  href={qs('purchase_bill', 'items')}
                  className="bos-btn bos-btn-secondary"
                >
                  Download purchase items
                </a>
              </div>
            </article>
          </section>
        </>
      )}
      <section className="bos-checklist">
        <PremiumIcon name="shield" size={20} />
        <div>
          <h2>GST review checklist</h2>
          <p>
            Confirm GSTIN and HSN/SAC accuracy, place of supply, reverse charge,
            applicable rates, credit/debit notes, advance receipts, exempt
            supplies, e-invoicing obligations and tax period. Drafts and
            unrecorded supplier invoices are excluded. These exports are working
            papers, not official GSTR JSON, and do not file returns or validate
            GSTR-2B matches.
          </p>
        </div>
      </section>
    </PremiumPage>
  );
}
