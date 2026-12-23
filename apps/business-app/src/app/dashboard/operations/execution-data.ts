import 'server-only';
import { operationsPermissions } from '@business-os/core/operations';
import { orderedBatches } from '../../../lib/mobile-pages';
import { operationsServices } from './service';
import { sections } from './sections';
import { creationDefinitions } from './operation-create';
import { closureSnapshot } from './closure/closure-snapshot';
import { loadHandoverSources } from './handover-data';
type Row = Record<string, unknown>;
type RowsResult = { rows: Row[]; total: number; page: number; page_size: 25 };
type Resource = PromiseSettledResult<RowsResult | null> | undefined;

function retrieved(result: Resource): RowsResult | null {
  return result?.status === 'fulfilled' ? result.value : null;
}

type Services = Awaited<ReturnType<typeof operationsServices>>;
async function project(s: Services, projectId: string) {
  if (!projectId) return null;
  const { data, error } = await s.client
    .from('projects')
    .select('id,name,code,status,project_type,site_address')
    .eq('organization_id', s.context.organizationId)
    .eq('id', projectId)
    .maybeSingle();
  if (error) throw Error('Execution project unavailable');
  return data;
}
function visible(
  result: Resource,
  keys: string[],
  limit: number,
  scope: string,
) {
  const page = retrieved(result);
  if (!page) return null;
  return {
    rows: page.rows.slice(0, limit).map((row) => {
      if (row.project_id != null && row.project_id !== scope)
        throw Error('Invalid execution scope');
      return Object.fromEntries(
        Object.entries(row).filter(
          ([k, v]) =>
            keys.includes(k) &&
            (typeof v === 'string' || typeof v === 'number'),
        ),
      );
    }),
  };
}
export async function executionData(s: Services, projectId: string) {
  const selected = await project(s, projectId);
  const scopedProject = selected?.id ?? '';
  const summary = scopedProject
    ? await s.operations.dashboard(scopedProject)
    : null;
  const permitted = {
    work: s.allowed(operationsPermissions.work_packages),
    tasks: s.allowed(operationsPermissions.project_tasks),
    materials: s.allowed('inventory.view'),
    quality: s.allowed(operationsPermissions.project_inspections),
    snags: s.allowed(operationsPermissions.project_snags),
  };

  const resources = scopedProject
    ? await Promise.allSettled([
        permitted.work
          ? s.operations.search('work_packages', { project_id: scopedProject })
          : Promise.resolve(null),
        permitted.tasks
          ? s.operations.search('project_tasks', { project_id: scopedProject })
          : Promise.resolve(null),
        permitted.materials
          ? s.operations.materials(scopedProject)
          : Promise.resolve(null),
        s.operations.timeline(scopedProject),
      ])
    : null;
  const allSections = sections.filter((section) =>
    s.allowed(operationsPermissions[section]),
  );

  const permissions: string[] = [
    'execution.manage',
    'task.manage',
    'milestone.manage',
    'handover.create',
    'material_issue.request',
    'inspection.create',
    'snag.create',
    'inventory.view',
    'cost.execution.view',
  ].filter((p) => s.allowed(p));
  const readiness = summary?.readiness;
  const ready =
    readiness && typeof readiness === 'object' && !Array.isArray(readiness)
      ? (readiness as Record<string, unknown>).ready
      : null;
  return {
    selected,
    permitted,
    permissions,
    allSections,
    summary: summary
      ? {
          progress: summary.progress,
          blocked_tasks: summary.blocked_tasks,
          overdue_tasks: summary.overdue_tasks,
          open_snags: summary.open_snags,
          readiness: { ready: typeof ready === 'boolean' ? ready : null },
        }
      : null,
    work: visible(
      resources?.[0],
      ['id', 'name', 'completion_percentage', 'notes', 'scope_state'],
      5,
      scopedProject,
    ),
    tasks: visible(
      resources?.[1],
      ['id', 'title', 'priority', 'status', 'planned_end'],
      6,
      scopedProject,
    ),
    materials: visible(
      resources?.[2],
      [
        'variant_id',
        'material',
        'unit',
        'purchased',
        'received',
        'issued',
        'shortage',
      ],
      5,
      scopedProject,
    ),
    timeline: visible(
      resources?.[3],
      ['id', 'action', 'entity_type', 'created_at', 'note'],
      6,
      scopedProject,
    ),
  };
}

async function creationForms(s: Services, projectId: string, label: string) {
  const allowed = creationDefinitions.filter((item) =>
    s.allowed(item.permission),
  );
  const references = new Set<string>();
  for (const definition of allowed)
    for (const reference of definition.references)
      if (reference !== 'projects') references.add(reference);
  const choices: Record<string, { id: string; label: string }[]> = {
    projects: [{ id: projectId, label }],
  };
  // Bounded per-project snapshots. A missing lookup is never treated as an
  // authorized choice; reconnect to obtain later pages when needed.
  await orderedBatches([...references], async (reference) => {
    try {
      const result = await s.operations.options(reference, projectId, '', 1);
      choices[reference] = result.rows;
    } catch {
      // The other independent action forms remain available.
    }
  });
  return {
    actions: allowed
      .filter((item) =>
        item.references.every((reference) => Object.hasOwn(choices, reference)),
      )
      .map((item) => item.action),
    choices,
  };
}

export async function loadExecution(user: string, org: string) {
  const s = await operationsServices('execution.view');
  if (s.context.userId !== user || s.context.organizationId !== org)
    return null;
  const options: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const next = await s.operations.options('projects', undefined, '', page);
    for (const row of next.rows) {
      if (seen.has(row.id) || options.length >= 250)
        throw Error('Execution list incomplete');
      seen.add(row.id);
      options.push({ id: row.id, label: row.label });
    }
    if (!next.has_more) break;
    if (!next.rows.length) throw Error('Execution list shifted');
  }
  const details = await orderedBatches(options, async (option) => {
    const detail = await executionData(s, option.id);
    if (detail.selected?.id !== option.id)
      throw Error('Project access changed');
    const address = detail.selected.site_address;
    const source =
      address && typeof address === 'object' && !Array.isArray(address)
        ? address
        : {};
    const site_address = Object.fromEntries(
      Object.entries(source).filter(
        ([k, v]) =>
          ['city', 'region', 'line1'].includes(k) && typeof v === 'string',
      ),
    );
    return {
      id: option.id,
      ...detail,
      creation: await creationForms(s, option.id, option.label),
      closure: await s.operations
        .closure(option.id)
        .then(closureSnapshot)
        .catch(() => null),
      handovers: await loadHandoverSources(s, option.id).catch(() => null),
      selected: { ...detail.selected, site_address },
    };
  });
  return {
    options,
    details,
    creationAccess: Object.fromEntries(
      details.map((detail) => [detail.id, detail.creation.actions]),
    ),
    handoverAccess: Object.fromEntries(
      details.flatMap((detail) =>
        (detail.handovers ?? []).map((item) => [
          item.id,
          {
            projectId: item.projectId,
            version: item.version,
            actions: item.actions,
            keys: item.keys,
          },
        ]),
      ),
    ),
    empty: await executionData(s, ''),
  };
}
