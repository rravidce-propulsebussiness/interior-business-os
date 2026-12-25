import 'server-only';
import {
  localDay,
  selectedDates,
  periodUrl,
  reportSummary,
  type Query,
  type ProjectRecord,
} from './report-filters';
import { ownerWorkspaceNavigation } from '../owner-workspace-navigation';
import Link from 'next/link';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { reportKinds } from '@business-os/core/automation';
import { createReportingRepository } from '@business-os/database/reporting';
import { createGstRepository } from '@business-os/database/gst';
import type { OwnerIconName } from '../owner-shell';

import { reportPermissions } from './service';

type Kind = (typeof reportKinds)[number];
type SavedReport = { id: string; kind: Kind; createdAt: string };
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
  const {
    selectedProject,
    bucket,
    totalProjects,
    ring,
    invoiceTotal,
    expenseTotal,
  } = reportSummary(projects, documents, query.projectId, from, to);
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
    scope: user.id + ':' + orgId,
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
