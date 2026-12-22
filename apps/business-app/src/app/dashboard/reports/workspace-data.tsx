import 'server-only';
import { ownerWorkspaceNavigation } from '../owner-workspace-navigation';
import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { reportFilterSchema, reportKinds } from '@business-os/core/automation';
import { createReportingRepository } from '@business-os/database/reporting';
import { createGstRepository } from '@business-os/database/gst';
import type { OwnerIconName } from '../owner-shell';

import { reportPermissions } from './service';

type Kind = (typeof reportKinds)[number];
type Period = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
type Query = {
  period?: string;
  from?: string;
  to?: string;
  projectId?: string;
};
type SavedReport = { id: string; kind: Kind; createdAt: string };
type ProjectRecord = { id: string; name: string; status: string };

const families: {
  title: string;
  description: string;
  icon: OwnerIconName;
  kinds: Kind[];
}[] = [
  {
    title: 'CRM & Sales',
    description: 'Leads, quotations and conversion',
    icon: 'leads',
    kinds: ['crm', 'sales'],
  },
  {
    title: 'Finance',
    description: 'Invoices, receivables and project costs',
    icon: 'billing',
    kinds: ['billing', 'receivables', 'cost'],
  },
  {
    title: 'Projects & Execution',
    description: 'Progress, inspections and handover',
    icon: 'projects',
    kinds: ['projects', 'execution', 'snags', 'handover'],
  },
  {
    title: 'Materials & Procurement',
    description: 'Purchases and material inventory',
    icon: 'purchases',
    kinds: ['procurement', 'inventory'],
  },
  {
    title: 'Subcontractors',
    description: 'Work orders and measurement records',
    icon: 'team',
    kinds: ['subcontractors'],
  },
];

function localDay(zone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (key: string) =>
    parts.find((part) => part.type === key)?.value ?? '01';
  return get('year') + '-' + get('month') + '-' + get('day');
}
function selectedDates(
  today: string,
  query: Query,
): { period: Period; from: string; to: string } {
  const allowed: Period[] = [
    'today',
    'week',
    'month',
    'quarter',
    'year',
    'custom',
  ];
  const period: Period = allowed.includes(query.period as Period)
    ? (query.period as Period)
    : 'month';
  const date = new Date(today + 'T12:00:00Z');
  let from = today.slice(0, 7) + '-01';
  if (period === 'today') from = today;
  if (period === 'week') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    from = date.toISOString().slice(0, 10);
  }
  if (period === 'quarter') {
    from =
      today.slice(0, 4) +
      '-' +
      String(Math.floor(date.getUTCMonth() / 3) * 3 + 1).padStart(2, '0') +
      '-01';
  }
  if (period === 'year') from = today.slice(0, 4) + '-01-01';
  const custom = reportFilterSchema.safeParse({
    from: query.from,
    to: query.to,
  });
  if (period === 'custom' && custom.success)
    return { period, from: custom.data.from, to: custom.data.to };
  return { period, from, to: today };
}
function periodUrl(
  kind: Kind,
  from: string,
  to: string,
  projectId: string | null,
): string {
  const query = new URLSearchParams({ from, to });
  if (projectId) query.set('projectId', projectId);
  return '/dashboard/reports/' + kind + '?' + query.toString();
}
function safeNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
export async function loadReportOverview({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const { repository, client, user } = await pageServices();
  const context = await activeOrganization();
  if (!context)
    return {
      empty: (
        <main id="main-content" className="rp-no-company">
          <h1>Choose a company to view reports.</h1>
          <Link href="/dashboard">Back to dashboard</Link>
        </main>
      ),
    };
  const org = await repository.organization(context.organizationId);
  if (!org)
    return {
      empty: (
        <main className="rp-no-company">
          <h1>Company unavailable.</h1>
          <Link href="/dashboard">Back to dashboard</Link>
        </main>
      ),
    };
  const orgId = context.organizationId;
  const allowedKinds = reportKinds.filter((kind) =>
    canAccess(context, {
      organizationId: orgId,
      permission: reportPermissions[kind],
    }),
  );
  const available = new Set<Kind>(allowedKinds);
  const canExport = canAccess(context, {
    organizationId: orgId,
    permission: 'report.export',
  });
  const canInvoice = canAccess(context, {
    organizationId: orgId,
    permission: 'invoice.view',
    moduleKey: 'billing',
  });
  const canProjects = canAccess(context, {
    organizationId: orgId,
    permission: 'project.view',
    moduleKey: 'projects',
  });
  const notificationsEnabled = canAccess(context, {
    organizationId: orgId,
    permission: 'notification.view',
  });
  const zone = org.default_timezone || 'Asia/Kolkata';
  const today = localDay(zone);
  const query = await searchParams;
  const { period, from, to } = selectedDates(today, query);
  const reporting = createReportingRepository(client, orgId);
  const [documents, projectResult, overview, histories] = await Promise.all([
    canInvoice
      ? createGstRepository(client)
          .list(orgId, 'all')
          .catch(() => null)
      : Promise.resolve(null),
    canProjects
      ? client
          .from('projects')
          .select('id,name,status')
          .eq('organization_id', orgId)
          .order('name')
          .limit(1000)
      : Promise.resolve(null),
    allowedKinds.length
      ? reporting.dashboard({ from, to }).catch(() => null)
      : Promise.resolve(null),
    canExport
      ? Promise.all(
          allowedKinds.map(async (kind) => {
            try {
              return { kind, result: await reporting.history(kind) };
            } catch {
              return { kind, result: null };
            }
          }),
        )
      : Promise.resolve([]),
  ]);
  const projects: ProjectRecord[] =
    projectResult && !projectResult.error
      ? (projectResult.data ?? []).map((project) => ({
          id: project.id,
          name: project.name,
          status: project.status,
        }))
      : [];
  const selectedProject =
    projects.find((project) => project.id === query.projectId) ?? null;
  const scopedProjects = selectedProject ? [selectedProject] : projects;
  const bucket = { active: 0, completed: 0, onHold: 0, planned: 0 };
  for (const project of scopedProjects) {
    const status = (project.status || '').toLowerCase();
    if (['completed', 'closed', 'handed_over'].includes(status))
      bucket.completed++;
    else if (['on_hold', 'blocked', 'delayed', 'paused'].includes(status))
      bucket.onHold++;
    else if (['active', 'in_progress', 'ongoing', 'execution'].includes(status))
      bucket.active++;
    else bucket.planned++;
  }
  const totalProjects = scopedProjects.length;
  const activePct = totalProjects ? (bucket.active / totalProjects) * 100 : 0;
  const holdPct = totalProjects
    ? ((bucket.active + bucket.onHold) / totalProjects) * 100
    : 0;
  const donePct = totalProjects
    ? ((bucket.active + bucket.onHold + bucket.completed) / totalProjects) * 100
    : 0;
  const ring = totalProjects
    ? 'conic-gradient(#15a568 0% ' +
      activePct +
      '%, #ff6a17 ' +
      activePct +
      '% ' +
      holdPct +
      '%, #f9ba25 ' +
      holdPct +
      '% ' +
      donePct +
      '%, #9aa5b4 ' +
      donePct +
      '% 100%)'
    : '#eef0f4';
  const docsInPeriod =
    documents?.filter((doc) => doc.date >= from && doc.date <= to) ?? null;
  const invoiceTotal =
    docsInPeriod
      ?.filter((doc) => doc.kind === 'sales_invoice' && doc.status === 'issued')
      .reduce((sum, doc) => sum + safeNumber(doc.total), 0) ?? null;
  const expenseTotal =
    docsInPeriod
      ?.filter(
        (doc) => doc.kind === 'purchase_bill' && doc.status === 'recorded',
      )
      .reduce((sum, doc) => sum + safeNumber(doc.total), 0) ?? null;
  const saved: SavedReport[] = histories
    .flatMap(({ kind, result }) =>
      (result?.rows ?? []).flatMap((row) =>
        typeof row.id === 'string' && typeof row.created_at === 'string'
          ? [{ id: row.id, kind, createdAt: row.created_at }]
          : [],
      ),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);
  const queryProjectId = selectedProject?.id ?? null;
  const firstReport = allowedKinds[0];
  const workItems = Object.entries(overview?.work ?? {})
    .filter(([, count]) => count > 0)
    .slice(0, 2);
  const insights: {
    title: string;
    detail: string;
    href: string;
    icon: OwnerIconName;
  }[] = workItems.map(([group, count]) => ({
    title:
      countFormat.format(count) +
      ' ' +
      (group === 'assigned' ? 'assigned to me' : group.replaceAll('_', ' ')),
    detail: 'Open current work queue',
    href: '/dashboard/work?group=' + encodeURIComponent(group),
    icon: 'calendar',
  }));
  if (available.has('receivables'))
    insights.push({
      title: 'Review payments due',
      detail: 'Check receivables and invoice aging',
      href: periodUrl('receivables', from, to, queryProjectId),
      icon: 'billing',
    });
  if (available.has('execution'))
    insights.push({
      title: 'Review project checks',
      detail: 'Tasks, inspections and site issues',
      href: periodUrl('execution', from, to, queryProjectId),
      icon: 'projects',
    });
  if (saved[0])
    insights.push({
      title: countFormat.format(saved.length) + ' recent saved reports',
      detail: 'Download PDF or CSV snapshots',
      href: '/dashboard/reports/snapshots/' + saved[0].id,
      icon: 'reports',
    });
  const visibleFamilies = families
    .map((family) => ({
      ...family,
      kinds: family.kinds.filter((kind) => available.has(kind)),
    }))
    .filter((family) => family.kinds.length > 0);
  const filters = {
    from,
    to,
    ...(queryProjectId ? { projectId: queryProjectId } : {}),
  };
  const accountEmail = user.email ?? '';
  const accountLabel =
    accountEmail.split('@')[0]?.split(/[._-]/).filter(Boolean).join(' ') ||
    'Company member';

  return {
    companyName: org.name,
    accountEmail,
    accountLabel,
    notificationsEnabled,
    navigation: ownerWorkspaceNavigation(context),
    props: {
      allowedKinds,
      bucket,
      canExport,
      canProjects,
      expenseTotal,
      filters,
      firstReport,
      from,
      insights,
      invoiceTotal,
      period,
      projects,
      queryProjectId,
      ring,
      saved,
      selectedProject,
      to,
      totalProjects,
      visibleFamilies,
      zone,
      documents:
        documents?.map(({ kind, status, date, total }) => ({
          kind,
          status,
          date,
          total,
        })) ?? null,
      hasProjects: Boolean(projectResult && !projectResult.error),
    },
  };
}
const countFormat = new Intl.NumberFormat('en-IN');
