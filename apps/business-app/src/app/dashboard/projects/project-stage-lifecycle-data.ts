import 'server-only';

import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectStageLifecycleActionsSchema,
  projectStageLifecycleTargetSchema,
} from './project-stage-lifecycle-model';
import type { Stage, StageExecution } from './project-v2-data';
import type {
  ProjectStageLifecycleAccess,
  ProjectStageLifecycleSource,
} from './project-stage-lifecycle-types';

const unavailable =
  'Current construction stage sources could not be confirmed.';
const sourceSchema = projectStageLifecycleTargetSchema
  .omit({ stageId: true })
  .extend({
    stage_id: z.uuid(),
    actions: projectStageLifecycleActionsSchema,
    blockers: z.array(z.string().max(1000)).max(100),
  })
  .strict();
const contextSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.literal(true),
    can_submit: z.boolean(),
    sources: z.array(sourceSchema).max(2000),
  })
  .strict();

export type ProjectStageLifecycleContext = {
  access: ProjectStageLifecycleAccess;
  sources: ProjectStageLifecycleSource[];
};

export function parseProjectStageLifecycleContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectStageLifecycleContext {
  const parsed = contextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw new Error(unavailable);
  const seen = new Set<string>();
  const sources = parsed.data.sources.map(({ stage_id, ...source }) => {
    if (
      seen.has(stage_id) ||
      (!parsed.data.can_submit && source.actions.length)
    )
      throw new Error(unavailable);
    seen.add(stage_id);
    const allowed =
      source.status === 'not_started'
        ? ['start']
        : source.status === 'in_progress'
          ? ['pause', 'submit_for_qc', 'mark_complete']
          : source.status === 'on_hold'
            ? ['resume']
            : source.status === 'ready_for_qc'
              ? ['reopen']
              : [];
    if (
      source.actions.some((action) => !allowed.includes(action)) ||
      (source.actions.includes('submit_for_qc') &&
        source.actions.includes('mark_complete')) ||
      (source.version === 2147483647 && source.actions.length > 0)
    )
      throw new Error(unavailable);
    return { stageId: stage_id, ...source };
  });
  sources.sort((a, b) => a.stageId.localeCompare(b.stageId));
  return {
    access: {
      schemaVersion: 1,
      complete: true,
      submit: parsed.data.can_submit,
    },
    sources,
  };
}

/** A read-only RPC: a failed refresh never creates an absent source or renews
 * an old action grant. The native queue retains its original submission. */
export async function loadProjectStageLifecycleContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectStageLifecycleContext> {
  if (
    !z.uuid().safeParse(organizationId).success ||
    !z.uuid().safeParse(projectId).success
  )
    throw new Error(unavailable);
  const { client } = await pageServices();
  const response = await client.rpc('construction_stage_execution_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return {
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    };
  if (response.error) throw new Error(unavailable);
  return parseProjectStageLifecycleContext(
    response.data,
    organizationId,
    projectId,
  );
}

/** Lifecycle grants must describe the same complete stages and execution state
 * shown by the independently loaded workspace. Missing rich rows are not a
 * not-started grant; refresh fails rather than exposing a stale action button. */
export function coherentProjectStageLifecycleSources(
  stages: Pick<Stage, 'id' | 'title'>[],
  execution: Pick<StageExecution, 'stageId' | 'status'>[],
  context: ProjectStageLifecycleContext,
): ProjectStageLifecycleSource[] {
  if (!context.access.complete) return [];
  const stageMap = new Map(stages.map((stage) => [stage.id, stage.title]));
  const executionMap = new Map(
    execution.map((row) => [row.stageId, row.status]),
  );
  if (
    stageMap.size !== stages.length ||
    executionMap.size !== execution.length ||
    stageMap.size !== context.sources.length ||
    context.sources.some(
      (source) =>
        stageMap.get(source.stageId) !== source.title ||
        executionMap.get(source.stageId) !== source.status,
    )
  )
    throw new Error(unavailable);
  return context.sources;
}
