import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createGstRepository } from '@business-os/database/gst';
import { createGstComplianceRepository } from '@business-os/database/gst-compliance';
import { createGstTemplatesRepository } from '@business-os/database/gst-templates';
import { ActionForm } from '@business-os/ui/action-form';
import {
  importGstr2b,
  markGstPeriodFiled,
  saveGstComplianceSettings,
} from './actions';
import { gstr1Readiness } from './gstr1-json';
import {
  EmptyState,
  PremiumIcon,
  PremiumPage,
  StatCard,
  StatGrid,
} from '../../premium-page';

export const dynamic = 'force-dynamic';
const money = (value: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(value));
function indiaMonth() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const get = (name: string) =>
    parts.find((part) => part.type === name)?.value ?? '01';
  return `${get('year')}-${get('month')}`;
}
function period(value: string) {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : indiaMonth();
  const [year, number] = month.split('-').map(Number);
  return {
    month,
    from: month + '-01',
    to: new Date(Date.UTC(year!, number!, 0)).toISOString().slice(0, 10),
  };
}

export default async function GstReports({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const context = await activeOrganization();
  if (!context)
    return (
      <PremiumPage narrow>
        <div className="bos-panel">
          <EmptyState
            icon="building"
            title="Select a company workspace"
            description="Select a company workspace before accessing GST compliance."
            action={<Link href="/dashboard">Dashboard</Link>}
          />
        </div>
      </PremiumPage>
    );
  const { authorization, client } = await pageServices();
  await authorization.requirePermission(context.organizationId, 'invoice.view');
  const selected = period((await searchParams).month ?? '');
  const templates = createGstTemplatesRepository(client);
  const compliance = createGstComplianceRepository(client);
  const [profile, settings, turnover, preview, sales, purchases] =
    await Promise.all([
      createGstRepository(client).profile(context.organizationId),
      compliance.settings(context.organizationId),
      compliance.turnover(context.organizationId, selected.from),
      compliance.preview(context.organizationId, selected.from),
      templates.filingRows(
        context.organizationId,
        selected.from,
        selected.to,
        'sales_invoice',
      ),
      templates.filingRows(
        context.organizationId,
        selected.from,
        selected.to,
        'purchase_bill',
      ),
    ]);
  const canManage = context.grants.some(
    (grant) =>
      grant.scope.kind === 'organization' &&
      grant.permission === 'billing.manage',
  );
  const readiness = gstr1Readiness(profile, settings, sales);
  const matched = purchases.filter(
    (row) => row.gstr2bStatus === 'matched',
  ).length;
  const mismatch = purchases.filter(
    (row) => row.gstr2bStatus === 'mismatch',
  ).length;
  const missing = purchases.filter(
    (row) => row.gstr2bStatus === 'missing',
  ).length;
  const pending = purchases.filter(
    (row) => row.itcEligibility === 'pending',
  ).length;
  const exportUrl = (kind: 'sales_invoice' | 'purchase_bill') =>
    '/dashboard/billing/gst-reports/export?' +
    new URLSearchParams({
      from: selected.from,
      to: selected.to,
      kind,
      format: 'summary',
    });

  return (
    <PremiumPage>
      <nav aria-label="Breadcrumb" className="bos-crumbs">
        <ol>
          <li>
            <Link href="/dashboard/finance">Finance</Link>
          </li>
          <li>
            <span aria-current="page">GST compliance</span>
          </li>
        </ol>
      </nav>
      <header className="bos-hero">
        <span className="bos-eyebrow">India GST · monthly control center</span>
        <div className="bos-hero-row">
          <div>
            <h1>GST compliance center</h1>
            <p>
              Prepare GSTR-1 upload JSON, reconcile supplier invoices with
              GSTR-2B, and estimate GST payable after eligible input credit.
              Final review, payment and filing remain on the GST portal.
            </p>
          </div>
          <a
            className="bos-btn bos-btn-light"
            href="https://services.gst.gov.in/services/login"
            target="_blank"
            rel="noreferrer"
          >
            Open GST portal ↗
          </a>
        </div>
      </header>
      <form method="get" className="bos-toolbar" aria-label="GST month">
        <label className="bos-field">
          Return month
          <input
            name="month"
            type="month"
            required
            defaultValue={selected.month}
          />
        </label>
        <button className="bos-btn bos-btn-primary" type="submit">
          <PremiumIcon name="calendar" size={15} /> View month
        </button>
      </form>
      <section aria-label="GST return estimate">
        <StatGrid>
          <StatCard
            icon="rupee"
            label="Output GST"
            value={money(preview.outputTax)}
            hint="Issued taxable sales"
          />
          <StatCard
            icon="shield"
            tone="blue"
            label="Eligible ITC"
            value={money(preview.eligibleItc)}
            hint={`Opening credit ${money(preview.openingItc)}`}
          />
          <StatCard
            icon="file"
            tone="burgundy"
            label="Estimated cash payable"
            value={money(preview.cashPayable)}
            hint={`Includes RCM cash ${money(preview.reverseChargeCash)}`}
          />
        </StatGrid>
      </section>

      <section className="bos-grid-2">
        <article className="bos-panel bos-register">
          <span className="bos-icon-tile bos-tone-orange">
            <PremiumIcon name="file" size={20} />
          </span>
          <h2>1. GSTR-1 outward supplies</h2>
          <p>
            {sales.length} issued documents · taxable turnover{' '}
            <strong>{money(preview.taxableTurnover)}</strong>. Exempt, nil-rated
            and non-GST supplies are reported separately and do not make this a
            Nil return.
          </p>
          {readiness.errors.length ? (
            <div className="bos-alert" role="alert">
              <strong>Fix before download:</strong>
              <ul>
                {readiness.errors.slice(0, 8).map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="bos-register-total">
              JSON validation <strong>Ready</strong>
            </p>
          )}
          <div className="bos-register-actions">
            {readiness.errors.length === 0 && (
              <a
                className="bos-btn bos-btn-primary"
                href={`/dashboard/billing/gst-reports/gstr1-json?month=${selected.month}`}
              >
                <PremiumIcon name="download" size={15} /> Download GSTR-1 JSON
              </a>
            )}
            <a
              className="bos-btn bos-btn-secondary"
              href={exportUrl('sales_invoice')}
            >
              Sales review CSV
            </a>
          </div>
        </article>
        <article className="bos-panel bos-register">
          <span className="bos-icon-tile bos-tone-blue">
            <PremiumIcon name="cart" size={20} />
          </span>
          <h2>2. GSTR-2B purchase matching</h2>
          <p>
            {purchases.length} recorded bills · {matched} matched · {mismatch}{' '}
            mismatch · {missing} missing · {pending} pending. Only matched,
            eligible supplier GST reduces normal output liability.
          </p>
          <p className="bos-register-total">
            Pending ITC <strong>{money(preview.pendingItc)}</strong>
          </p>
          {canManage && (
            <ActionForm
              action={importGstr2b}
              label="Import and reconcile GSTR-2B"
            >
              <input type="hidden" name="month" value={selected.month} />
              <label className="bos-field">
                GST portal GSTR-2B JSON (maximum 5 MB)
                <input
                  name="gstr2b"
                  type="file"
                  accept="application/json,.json"
                  required
                />
              </label>
            </ActionForm>
          )}
          <a
            className="bos-btn bos-btn-secondary"
            href={exportUrl('purchase_bill')}
          >
            Purchase review CSV
          </a>
        </article>
      </section>

      <section className="bos-grid-2">
        <article className="bos-panel">
          <h2>Return calculation</h2>
          <dl>
            <div>
              <dt>Output GST</dt>
              <dd>{money(preview.outputTax)}</dd>
            </div>
            <div>
              <dt>ITC utilized</dt>
              <dd>{money(preview.itcUtilized)}</dd>
            </div>
            <div>
              <dt>Reverse charge paid in cash</dt>
              <dd>{money(preview.reverseChargeCash)}</dd>
            </div>
            <div>
              <dt>Estimated cash payable</dt>
              <dd>{money(preview.cashPayable)}</dd>
            </div>
            <div>
              <dt>ITC carried forward</dt>
              <dd>{money(preview.closingItc)}</dd>
            </div>
          </dl>
          <p>
            A steel bill with valid GST reduces payable only after it matches
            GSTR-2B and is eligible. Buying it after an earlier return does not
            reopen that return; credit is used in its eligible later period.
          </p>
          {preview.filed ? (
            <p className="bos-alert">
              Locked as filed{preview.arn ? ` · ARN ${preview.arn}` : ''}.
            </p>
          ) : canManage ? (
            <ActionForm
              action={markGstPeriodFiled}
              label="Confirm filed and lock carry-forward"
            >
              <input type="hidden" name="month" value={selected.month} />
              <label className="bos-field">
                GST ARN (optional, enter after portal filing)
                <input
                  name="arn"
                  maxLength={30}
                  placeholder="ARN from GST portal"
                />
              </label>
              <p>Use only after the return has actually been filed on GSTN.</p>
            </ActionForm>
          ) : null}
        </article>
        <article className="bos-panel">
          <h2>Return settings</h2>
          {canManage ? (
            <ActionForm
              action={saveGstComplianceSettings}
              label="Save GST settings"
            >
              <label className="bos-field">
                Filing frequency
                <select
                  name="filingFrequency"
                  defaultValue={settings.filingFrequency}
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly / QRMP</option>
                </select>
              </label>
              <label className="bos-field">
                Required HSN/SAC digits
                <select
                  name="hsnDigits"
                  defaultValue={String(settings.hsnDigits)}
                >
                  <option value="4">4 digits</option>
                  <option value="6">6 digits</option>
                </select>
              </label>
              <p>
                Turnover is calculated automatically from issued invoices:
                previous FY <strong>{money(turnover.priorYearTurnover)}</strong>
                {' · '}current FY through this month{' '}
                <strong>{money(turnover.currentYearTurnover)}</strong>.
              </p>
            </ActionForm>
          ) : (
            <p>Ask a billing manager to update GST return settings.</p>
          )}
        </article>
      </section>
      <section className="bos-checklist">
        <PremiumIcon name="shield" size={20} />
        <div>
          <h2>What belongs where</h2>
          <p>
            Customer invoices create outward GST. Registered supplier tax
            invoices may create ITC after GSTR-2B matching. A non-GST carpenter
            bill records cost with no credit. Employee salary or daily wages go
            to Payroll/Labour and never to the GST purchase register. A
            customer-facing pure-labour bill is exempt only for original work on
            one stand-alone residential unit, with no contractor-supplied
            material and a saved Entry 11 declaration. Reverse charge is shown
            as cash payable for review.
          </p>
        </div>
      </section>
    </PremiumPage>
  );
}
