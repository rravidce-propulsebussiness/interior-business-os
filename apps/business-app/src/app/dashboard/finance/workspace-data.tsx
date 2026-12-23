import 'server-only';
import { validGstDates, loadSavedGst } from './gst-window';
import { filterFinanceRegister } from './register';
import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createGstRepository } from '@business-os/database/gst';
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
  saveGstHistory = false,
  searchParams,
}: {
  saveGstHistory?: boolean;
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
  const sales = all.filter((doc) => doc.kind === 'sales_invoice');
  const bills = all.filter((doc) => doc.kind === 'purchase_bill');
  // Show advance proformas alongside GST sales invoices in one Finance register.
  // A proforma is not proof of payment and is not a GST tax invoice.
  const invoiceRows = [
    ...sales.map((d) => ({
      id: d.id,
      number: d.number ?? 'Draft',
      partyName: d.partyName,
      date: d.date,
      total: Number(d.total),
      status: d.status,
      detail: d.status === 'issued' ? 'Issued' : 'Draft',
      href: '/dashboard/billing/' + d.id,
    })),
    ...(advanceProformas.data ?? []).map((d) => ({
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
  const expenseRows = bills.sort(
    (a, b) =>
      b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
  );
  const acceptedOrders = marketplace.filter(
    (order) => order.status === 'accepted',
  );
  const register = filterFinanceRegister(
    { invoiceRows, expenseRows, acceptedOrders },
    params,
  );
  const paidLabour = labour.filter((row) => row.status === 'paid');
  const india = indianToday();
  const gstFrom = params.from ?? india.first;
  const gstTo = params.to ?? india.today;
  const gstInvalid = !validGstDates(gstFrom, gstTo);
  const readGst = async (start: string) => {
    const repository = createGstTemplatesRepository(client);
    const [sales, purchases] = await Promise.all([
      repository.filingRows(orgId, start, gstTo, 'sales_invoice'),
      repository.filingRows(orgId, start, gstTo, 'purchase_bill'),
    ]);
    return { sales, purchases };
  };
  const savedGst =
    tab === 'gst' && !gstInvalid && saveGstHistory
      ? await loadSavedGst(gstFrom, gstTo, readGst).catch(() => null)
      : null;
  const gstReports = saveGstHistory
    ? (savedGst?.gstReports ?? null)
    : tab === 'gst' && !gstInvalid
      ? await readGst(gstFrom).catch(() => null)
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
    userId: ctx.userId,
    billingRows: all,
    params,
    canRecord: grants.has('payment.record'),
    props: {
      canCreate,
      canPayments,
      canMarketplace,
      bottomNav,
      headlineAction,
      tab,
      ...register,
      ...(savedGst ? { gstSavedFrom: savedGst.gstSavedFrom } : {}),
      gstFrom,
      gstTo,
      gstInvalid,
      gstReports,
      paidTotal: paidLabour.reduce((sum, d) => sum + Number(d.netAmount), 0),
      expenseRows: register.expenseRows.map(
        ({ id, date, total, number, partyName, status }) => ({
          id,
          date,
          total,
          number,
          partyName,
          status,
        }),
      ),
      acceptedOrders: register.acceptedOrders.map(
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
