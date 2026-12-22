import 'server-only';
import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import {
  createGstRepository,
  type GstDocumentRow,
} from '@business-os/database/gst';
import {
  createMarketplaceRepository,
  type MarketplaceOrder,
} from '@business-os/database/marketplace';
import {
  createLabourDisbursementsRepository,
  type LabourDisbursement,
} from '@business-os/database/labour-disbursements';
import type { OwnerNavItem } from '../owner-shell';

import { createGstTemplatesRepository } from '@business-os/database/gst-templates';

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
function fromDate(period: Period): string | null {
  if (period === 'all') return null;
  const now = new Date();
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() -
        (period === 'month' ? 0 : period === 'quarter' ? 2 : 11),
      1,
    ),
  );
  return start.toISOString().slice(0, 10);
}
function indianToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const value = (key: string) =>
    parts.find((p) => p.type === key)?.value ?? '01';
  return {
    today: value('year') + '-' + value('month') + '-' + value('day'),
    first: value('year') + '-' + value('month') + '-01',
  };
}
export async function loadFinanceOverview({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    period?: string;
    q?: string;
    month?: string;
    from?: string;
    to?: string;
    contract_id?: string;
    payment_page?: string;
  }>;
}) {
  const { authorization, repository, client, user } = await pageServices();
  const ctx = await activeOrganization();
  if (!ctx)
    return {
      empty: (
        <main className="fw-empty">
          <h1>Select a company to open Finance.</h1>
          <Link href="/dashboard">Dashboard</Link>
        </main>
      ),
    };
  await authorization.requirePermission(ctx.organizationId, 'invoice.view');
  const org = await repository.organization(ctx.organizationId);
  if (!org)
    return { empty: <main className="fw-empty">Company unavailable.</main> };
  const params = await searchParams;
  const tab: Tab = tabs.some((t) => t.id === params.tab)
    ? (params.tab as Tab)
    : 'invoices';
  const period: Period = ['month', 'quarter', 'year', 'all'].includes(
    params.period ?? '',
  )
    ? (params.period as Period)
    : 'all';
  const q = (params.q ?? '').trim().slice(0, 80).toLowerCase();
  const grants = new Set(
    ctx.grants
      .filter((g) => g.scope.kind === 'organization')
      .map((g) => g.permission),
  );
  const canCreate = grants.has('invoice.create');
  const canPayments = grants.has('payment.view');
  const canMarketplace = grants.has('purchase.view');
  const orgId = ctx.organizationId;
  const gst = createGstRepository(client);
  const [all, advanceProformas, marketplace, labour] = await Promise.all([
    gst.list(orgId, 'all'),
    tab === 'invoices'
      ? client
          .from('invoices')
          .select(
            'id,invoice_number,status,total,issue_date,created_at,project_id',
          )
          .eq('organization_id', orgId)
          .eq('invoice_type', 'proforma')
          .order('created_at', { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    tab === 'expenses' && canMarketplace
      ? createMarketplaceRepository(client).orders(orgId, 'buyer')
      : Promise.resolve([] as MarketplaceOrder[]),
    tab === 'expenses' && canPayments
      ? createLabourDisbursementsRepository(client).list(
          orgId,
          new Date(
            Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
          )
            .toISOString()
            .slice(0, 10),
          new Date().toISOString().slice(0, 10),
        )
      : Promise.resolve([] as LabourDisbursement[]),
  ]);
  const cutoff = fromDate(period);
  const inPeriod = all.filter((doc) => !cutoff || doc.date >= cutoff);
  const sales = inPeriod.filter((doc) => doc.kind === 'sales_invoice');
  const issued = sales.filter((doc) => doc.status === 'issued');
  const bills = inPeriod.filter((doc) => doc.kind === 'purchase_bill');
  const recorded = bills.filter((doc) => doc.status === 'recorded');
  const filterRows = (rows: GstDocumentRow[]) =>
    rows
      .filter(
        (doc) =>
          !q ||
          [doc.number ?? '', doc.partyName, doc.status]
            .join(' ')
            .toLowerCase()
            .includes(q),
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.createdAt.localeCompare(a.createdAt),
      );
  // Show advance proformas alongside GST sales invoices in one Finance register.
  // A proforma is not proof of payment and is not a GST tax invoice.
  const invoiceRows = [
    ...filterRows(sales).map((d) => ({
      id: d.id,
      number: d.number ?? 'Draft',
      partyName: d.partyName,
      date: d.date,
      total: Number(d.total),
      status: d.status,
      detail: d.status === 'issued' ? 'Issued' : 'Draft',
      href: '/dashboard/billing/' + d.id,
    })),
    ...(advanceProformas.data ?? [])
      .filter(
        (d) =>
          (!cutoff || (d.issue_date ?? d.created_at.slice(0, 10)) >= cutoff) &&
          (!q ||
            [d.invoice_number ?? '', d.status, 'project advance', 'proforma']
              .join(' ')
              .toLowerCase()
              .includes(q)),
      )
      .map((d) => ({
        id: d.id,
        number: d.invoice_number ?? 'Project advance',
        partyName: 'Project advance · Proforma',
        date: d.issue_date ?? d.created_at.slice(0, 10),
        total: Number(d.total),
        status: d.status,
        detail: 'Proforma · Not a receipt',
        href: '/dashboard/finance/invoices/' + d.id + '/pdf',
      })),
  ].sort(
    (a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number),
  );
  const expenseRows = filterRows(bills);
  const acceptedOrders = marketplace.filter(
    (order) =>
      order.status === 'accepted' &&
      (!q ||
        [order.productName, order.sellerName]
          .join(' ')
          .toLowerCase()
          .includes(q)),
  );
  const paidLabour = labour.filter((row) => row.status === 'paid');
  const india = indianToday();
  const gstFrom = params.from ?? india.first;
  const gstTo = params.to ?? india.today;
  const validIso = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  const gstInvalid =
    !validIso(gstFrom) ||
    !validIso(gstTo) ||
    gstFrom > gstTo ||
    Date.parse(gstTo) - Date.parse(gstFrom) > 366 * 86400000;
  const gstReports =
    tab === 'gst' && !gstInvalid
      ? await Promise.all([
          createGstTemplatesRepository(client).filingRows(
            orgId,
            gstFrom,
            gstTo,
            'sales_invoice',
          ),
          createGstTemplatesRepository(client).filingRows(
            orgId,
            gstFrom,
            gstTo,
            'purchase_bill',
          ),
        ])
          .then(([sales, purchases]) => ({ sales, purchases }))
          .catch(() => null)
      : null;
  const nav: OwnerNavItem[] = [
    { label: 'Dashboard', href: '/dashboard', icon: 'dashboard' },
    { label: 'Finance', href: '/dashboard/finance', icon: 'billing' },
    { label: 'Projects', href: '/dashboard/projects', icon: 'projects' },
    ...(grants.has('team.manage')
      ? [
          {
            label: 'Employees',
            href: '/dashboard/employees',
            icon: 'team' as const,
          },
        ]
      : []),
    { label: 'Settings', href: '/dashboard/settings', icon: 'settings' },
    { label: 'Billing & Plans', href: '/dashboard/billing', icon: 'billing' },
  ];
  const bottomNav = [
    { label: 'Dashboard', href: '/dashboard', icon: 'dashboard' as const },
    {
      label: 'Projects',
      href: '/dashboard/projects',
      icon: 'projects' as const,
    },
    { label: 'Finance', href: '/dashboard/finance', icon: 'billing' as const },
    ...(grants.has('team.manage')
      ? [
          {
            label: 'Employees',
            href: '/dashboard/employees',
            icon: 'team' as const,
          },
        ]
      : []),
    { label: 'Team', href: '/dashboard/company/team', icon: 'team' as const },
    {
      label: 'Settings',
      href: '/dashboard/settings',
      icon: 'settings' as const,
    },
  ];
  const headlineAction =
    tab === 'invoices'
      ? {
          label: 'Create invoice',
          href: '/dashboard/billing/new?kind=sales_invoice',
        }
      : tab === 'expenses'
        ? {
            label: 'Record expense',
            href: '/dashboard/billing/new?kind=purchase_bill',
          }
        : null;
  return {
    companyName: org.name,
    email: user.email,
    nav,
    notificationsEnabled: grants.has('notification.view'),
    orgId,
    params,
    canRecord: grants.has('payment.record'),
    props: {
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
      issuedTotal: issued.reduce((sum, d) => sum + Number(d.total), 0),
      recordedTotal: recorded.reduce((sum, d) => sum + Number(d.total), 0),
      billCount: bills.length,
      paidTotal: paidLabour.reduce((sum, d) => sum + Number(d.netAmount), 0),
      expenseRows: expenseRows.map(
        ({ id, date, total, number, partyName, status }) => ({
          id,
          date,
          total,
          number,
          partyName,
          status,
        }),
      ),
      acceptedOrders: acceptedOrders.map(
        ({ id, createdAt, quantity, total, sellerName, productName }) => ({
          id,
          createdAt,
          quantity,
          total,
          sellerName,
          productName,
        }),
      ),
    },
  };
}
