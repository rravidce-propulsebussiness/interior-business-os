import 'server-only';
import {
  stageFlowStepSchema,
  stageItemGuideSchema,
} from '@business-os/core/quotation-stage-requirements';
import type { createMarketplaceRepository } from '@business-os/database/marketplace';

export const incompleteProjectWorkspace =
  'The complete project workspace could not be read. Its previous saved copy remains held.';
type ReadResult = { data: unknown; error: unknown; count?: number | null };
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const array = (value: unknown): value is unknown[] => Array.isArray(value);
const rows = (value: unknown, key?: string) =>
  array(value) &&
  value.every(
    (row) =>
      object(row) &&
      (!key || (typeof row[key] === 'string' && row[key].length > 0)),
  );
const strings = (value: unknown) =>
  array(value) &&
  value.every((item) => typeof item === 'string' && item.length > 0);

// Only an authenticated canonical read RPC's explicit permission refusal is
// authoritative panel absence. Network/provider/parser errors are never empty
// business state. These calls cannot write or renew any editing capability.
const deniedPanels: Record<string, string> = {
  project_site_read: 'Site records',
  construction_project_read: 'Construction stages',
  construction_stage_record_read: 'Stage record links',
  project_stage_guidance_read: 'Stage guidance',
  project_stage_checklist_read: 'Work and field checks',
  construction_stage_qc_item_read: 'On-site QC records',
  construction_quality_read: 'Structural inspections',
  construction_stage_execution_read: 'Stage execution',
  project_material_access_read: 'Material delivery records',
  project_agreement_read: 'Agreement records',
  project_preflight_read: 'Preflight records',
  project_advance_read: 'Advance records',
  project_stage_item_schedule_read: 'Item schedules',
  project_curing_read: 'Curing records',
  project_boq_items_read: 'BOQ items',
  project_design_flow_read: 'Design records',
};
const shapes: Record<string, (value: unknown) => boolean> = {
  project_site_read: (v) =>
    object(v) &&
    object(v.project) &&
    typeof v.project.id === 'string' &&
    typeof v.stage === 'string' &&
    typeof v.can_manage === 'boolean' &&
    [
      'reports',
      'materials',
      'checks',
      'media',
      'designs',
      'team',
      'gate',
    ].every((key) => rows(v[key], 'id')) &&
    rows(v.member_options, 'id') &&
    (v.member_options as Record<string, unknown>[]).every(
      (row) => typeof row.label === 'string',
    ),
  construction_project_read: (v) =>
    object(v) &&
    rows(v.stages, 'id') &&
    rows(v.roles, 'id') &&
    (v.stages as Record<string, unknown>[]).every(
      (row) =>
        typeof row.title === 'string' &&
        typeof row.status === 'string' &&
        strings(row.activities) &&
        strings(row.inspection_topics) &&
        strings(row.dependencies),
    ),
  construction_stage_record_read: (v) =>
    object(v) && rows(v.links, 'stage_id') && rows(v.options, 'id'),
  project_stage_guidance_read: (v) =>
    rows(v, 'stage_id') &&
    (v as Record<string, unknown>[]).every(
      (row) =>
        strings(row.materials) &&
        strings(row.reports) &&
        array(row.flow) &&
        array(row.guides) &&
        row.flow.every((item) => stageFlowStepSchema.safeParse(item).success) &&
        row.guides.every(
          (item) => stageItemGuideSchema.safeParse(item).success,
        ),
    ),
  project_stage_checklist_read: (v) =>
    object(v) &&
    rows(v.work, 'stage_id') &&
    rows(v.checks, 'id') &&
    rows(v.optional, 'stage_id') &&
    rows(v.events, 'stage_id') &&
    (v.optional as Record<string, unknown>[]).every(
      (row) =>
        Number.isInteger(row.index) &&
        typeof row.title === 'string' &&
        row.title.length > 0,
    ) &&
    (v.events as Record<string, unknown>[]).every(
      (row) => typeof row.action === 'string' && row.action.length > 0,
    ),
  construction_stage_qc_item_read: (v) =>
    object(v) && typeof v.can_review === 'boolean' && rows(v.reviews, 'id'),
  construction_quality_read: (v) => object(v) && rows(v.stages, 'stage_id'),
  construction_stage_execution_read: (v) =>
    rows(v, 'stage_id') &&
    (v as Record<string, unknown>[]).every(
      (row) => typeof row.status === 'string' && strings(row.blockers),
    ),
  project_material_access_read: (v) =>
    object(v) &&
    typeof v.can_order === 'boolean' &&
    typeof v.can_approve === 'boolean' &&
    rows(v.grants, 'user_id') &&
    rows(v.delivery, 'id'),
  project_agreement_read: (v) =>
    object(v) && typeof v.execution_authorized === 'boolean',
  project_preflight_read: (v) =>
    object(v) &&
    ['inspection_done', 'measurements_done', 'signed_ready'].every(
      (key) => typeof v[key] === 'boolean',
    ),
  project_advance_read: (v) => object(v) && typeof v.available === 'boolean',
  project_stage_item_schedule_read: (v) =>
    rows(v, 'stage_id') &&
    (v as Record<string, unknown>[]).every(
      (row) =>
        typeof row.kind === 'string' &&
        ['work', 'check', 'test', 'qc', 'material'].includes(row.kind) &&
        typeof row.index === 'number',
    ),
  project_curing_read: (v) =>
    object(v) &&
    rows(v.plans, 'id') &&
    rows(v.rounds, 'plan_id') &&
    typeof v.can_record === 'boolean' &&
    typeof v.can_plan === 'boolean' &&
    typeof v.supervisor === 'boolean' &&
    (v.plans as Record<string, unknown>[]).every((row) =>
      strings(row.round_times),
    ) &&
    (v.rounds as Record<string, unknown>[]).every((row) =>
      ['recorded', 'due', 'missed', 'upcoming'].includes(String(row.status)),
    ),
  project_boq_items_read: (v) =>
    rows(v, 'id') &&
    (v as Record<string, unknown>[]).every(
      (row) => typeof row.name === 'string' && row.name.length > 0,
    ),
  project_design_flow_read: (v) =>
    object(v) && rows(v.designs, 'id') && rows(v.decisions, 'design_id'),
  lead_quotation_list: (v) => rows(v, 'quotation_id'),
  quotation_final_choices: object,
  project_client_request_list: (v) => rows(v, 'id'),
};

export function requireProjectRpcRead(
  name: string,
  result: ReadResult | null,
  selected = true,
): string | null {
  if (!selected) return null;
  if (result?.error) {
    if (
      object(result.error) &&
      result.error.code === '42501' &&
      result.data === null &&
      deniedPanels[name]
    )
      return deniedPanels[name];
    throw Error(incompleteProjectWorkspace);
  }
  const shape = shapes[name];
  if (!result || !shape || !shape(result.data))
    throw Error(incompleteProjectWorkspace);
  return null;
}

export function requireProjectTableRead(
  result: ReadResult | null,
  options: {
    selected?: boolean;
    single?: boolean;
    window?: number;
    offset?: number;
  } = {},
) {
  if (options.selected === false) return;
  if (!result || result.error) throw Error(incompleteProjectWorkspace);
  if (options.single) {
    if (result.data !== null && !object(result.data))
      throw Error(incompleteProjectWorkspace);
    return;
  }
  if (
    !rows(result.data) ||
    !Number.isSafeInteger(result.count) ||
    result.count! < 0 ||
    (result.data as unknown[]).length !==
      Math.min(
        Math.max(0, result.count! - (options.offset ?? 0)),
        options.window ?? result.count!,
      )
  )
    throw Error(incompleteProjectWorkspace);
}

/** Preserve the existing bounded display windows, while proving that the
 * provider returned their complete contents instead of a partial page. */
export const projectCompleteCount = { count: 'exact' as const };

export function requireProjectMappedRows(raw: unknown, mapped: unknown[]) {
  if (!array(raw) || raw.length !== mapped.length)
    throw Error(incompleteProjectWorkspace);
}

type ProjectClient = Parameters<typeof createMarketplaceRepository>[0];
export async function completeProjectIndustries(client: ProjectClient) {
  const result = await client
    .from('industries')
    .select('*', projectCompleteCount)
    .eq('status', 'active')
    .order('name');
  requireProjectTableRead(result);
  return result.data!;
}

/** Progress is an aggregate over all visible tasks, not a display window. Read
 * deterministic bounded pages and fail explicitly if a bounded bootstrap is
 * too large. The native 12,000-row *prior reuse inventory* does not truncate
 * incoming project tasks. Each page must match one unchanged exact total. */
export async function readProjectWorkspaceTasks(
  client: ProjectClient,
  organizationId: string,
  projectId: string,
  requireComplete: boolean,
) {
  const query = () =>
    client
      .from('project_tasks')
      .select(
        'id,project_id,title,status,planned_start,completion_percentage,weight',
        requireComplete ? projectCompleteCount : undefined,
      )
      .eq('organization_id', organizationId)
      .eq('project_id', projectId);
  if (!requireComplete) return query().limit(1200);
  const pageSize = 500;
  const all: NonNullable<Awaited<ReturnType<typeof query>>['data']> = [];
  const seen = new Set<string>();
  let count: number | null = null;
  for (let offset = 0; ; offset += pageSize) {
    const result = await query()
      .order('id')
      .range(offset, offset + pageSize - 1);
    requireProjectTableRead(result, { window: pageSize, offset });
    if (count !== null && count !== result.count)
      throw Error(incompleteProjectWorkspace);
    count = result.count!;
    if (count > 50000) throw Error(incompleteProjectWorkspace);
    for (const row of result.data!) {
      if (typeof row.id !== 'string' || seen.has(row.id))
        throw Error(incompleteProjectWorkspace);
      seen.add(row.id);
      all.push(row);
    }
    if (all.length === count) return { ...result, data: all };
  }
}
