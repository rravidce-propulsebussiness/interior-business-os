import { reportFilterSchema } from '@business-os/core/automation';
type Period = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
export type Query = {
  period?: string;
  from?: string;
  to?: string;
  projectId?: string;
};
export type ProjectRecord = { id: string; name: string; status: string };

export function localDay(zone: string): string {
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
export function selectedDates(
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
export function periodUrl(
  kind: string,
  from: string,
  to: string,
  projectId: string | null,
): string {
  const query = new URLSearchParams({ from, to });
  if (projectId) query.set('projectId', projectId);
  return '/dashboard/reports/' + kind + '?' + query.toString();
}
export function safeNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

type ReportDocument = {
  date: string;
  kind: string;
  status: string;
  total: unknown;
};
export function reportSummary(
  projects: ProjectRecord[],
  documents: ReportDocument[] | null,
  projectId: string | undefined,
  from: string,
  to: string,
) {
  const selectedProject =
    projects.find((project) => project.id === projectId) ?? null;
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

  return {
    selectedProject,
    bucket,
    totalProjects,
    ring,
    invoiceTotal,
    expenseTotal,
  };
}

// Use only the current authorized report payload. Never substitute an unrelated
// project or the whole company when a selected project has disappeared.
export function savedReportFilters(
  data: {
    zone: string;
    projects: ProjectRecord[];
    documents: ReportDocument[] | null;
    canProjects?: boolean;
    insights: { href: string }[];
  },
  query: Query,
  today = localDay(data.zone),
) {
  const { period, from, to } = selectedDates(today, query);
  if (
    period === 'custom' &&
    (query.from || query.to) &&
    (query.from !== from || query.to !== to)
  )
    return null;
  const summary = reportSummary(
    data.projects,
    data.documents,
    query.projectId,
    from,
    to,
  );
  if (query.projectId && (!data.canProjects || !summary.selectedProject))
    return null;
  const queryProjectId = summary.selectedProject?.id ?? null;
  const insights = data.insights.map((item) => {
    const kind = /^\/dashboard\/reports\/(execution|receivables)\?/.exec(
      item.href,
    )?.[1];
    return kind
      ? { ...item, href: periodUrl(kind, from, to, queryProjectId) }
      : item;
  });
  return {
    ...summary,
    period,
    from,
    to,
    queryProjectId,
    filters: {
      from,
      to,
      ...(queryProjectId ? { projectId: queryProjectId } : {}),
    },
    insights,
  };
}
