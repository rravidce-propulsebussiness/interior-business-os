import 'server-only';

import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import type { Stage, StageItemPlan } from './project-v2-data';
import {
  PROJECT_SCHEDULE_MAX_VERSION,
  type ProjectScheduleAccess,
  type ProjectScheduleSource,
} from './project-schedule-types';

const unavailable = 'Current project planning sources could not be confirmed.';
const canonicalTitle = z
  .string()
  .min(2)
  .max(180)
  .refine((value) => value === value.trim());
const sourceSchema = z
  .object({
    stage_id: z.uuid(),
    kind: z.enum(['work', 'check']),
    index: z.number().int().min(0).max(49),
    title: canonicalTitle,
    version: z.number().int().min(0).max(PROJECT_SCHEDULE_MAX_VERSION),
    planned_start: z.iso.date().nullable(),
    planned_finish: z.iso.date().nullable(),
    note: z.string().max(500),
  })
  .strict()
  .refine((value) =>
    value.version === 0
      ? value.planned_start === null &&
        value.planned_finish === null &&
        value.note === ''
      : value.planned_start !== null &&
        value.planned_finish !== null &&
        value.planned_finish >= value.planned_start,
  );
const contextSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.literal(true),
    can_submit: z.boolean(),
    // The record protocol has room for 12,000 rows, including one project
    // detail. Reject an oversized inventory rather than issuing a partial grant.
    sources: z.array(sourceSchema).max(11999),
  })
  .strict();

export type ProjectScheduleContext = {
  access: ProjectScheduleAccess;
  sources: ProjectScheduleSource[];
};

export function parseProjectScheduleContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectScheduleContext {
  const parsed = contextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw new Error(unavailable);
  const seen = new Set<string>();
  const sources = parsed.data.sources.map((source) => {
    const id = `${source.stage_id}:${source.kind}:${source.index}`;
    if (seen.has(id)) throw new Error(unavailable);
    seen.add(id);
    return {
      id,
      stageId: source.stage_id,
      kind: source.kind,
      index: source.index,
      title: source.title,
      version: source.version,
      plannedStart: source.planned_start,
      plannedFinish: source.planned_finish,
      note: source.note,
    };
  });
  sources.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    access: {
      schemaVersion: 1,
      complete: true,
      submit: parsed.data.can_submit,
    },
    sources,
  };
}

/** This RPC independently checks current project membership and planning
 * eligibility. Transport/schema failures must not renew an absence grant. */
export async function loadProjectScheduleContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectScheduleContext> {
  if (
    !z.uuid().safeParse(organizationId).success ||
    !z.uuid().safeParse(projectId).success
  )
    throw new Error(unavailable);
  const { client } = await pageServices();
  const response = await client.rpc('project_stage_item_schedule_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    };
  if (response.error) throw new Error(unavailable);
  return parseProjectScheduleContext(response.data, organizationId, projectId);
}

/** Match the independently authorized item inventory to the displayed stages.
 * An empty/failed rich schedule read is repaired from authoritative sources,
 * never interpreted as version zero. Historical non-target rows are retained. */
export function coherentProjectSchedulePlans(
  stages: Pick<Stage, 'id' | 'activities' | 'inspectionTopics'>[],
  plans: StageItemPlan[],
  context: ProjectScheduleContext,
): StageItemPlan[] {
  if (!context.access.complete) return plans;
  const expected = new Map<string, string>();
  const stageIds = new Set<string>();
  for (const stage of stages) {
    if (!z.uuid().safeParse(stage.id).success || stageIds.has(stage.id))
      throw new Error(unavailable);
    stageIds.add(stage.id);
    for (const [kind, items] of [
      ['work', stage.activities],
      ['check', stage.inspectionTopics],
    ] as const) {
      for (const [index, title] of items.entries()) {
        if (index > 49) break;
        if (!canonicalTitle.safeParse(title).success)
          throw new Error(unavailable);
        expected.set(`${stage.id}:${kind}:${index}`, title);
      }
    }
  }
  if (
    expected.size !== context.sources.length ||
    context.sources.some((source) => expected.get(source.id) !== source.title)
  )
    throw new Error(unavailable);
  return [
    ...plans.filter(
      (plan) => !expected.has(`${plan.stageId}:${plan.kind}:${plan.index}`),
    ),
    ...context.sources.flatMap((source) =>
      source.version === 0
        ? []
        : [
            {
              stageId: source.stageId,
              kind: source.kind,
              index: source.index,
              title: source.title,
              plannedStart: source.plannedStart!,
              plannedFinish: source.plannedFinish!,
              note: source.note,
              version: source.version,
            },
          ],
    ),
  ];
}
