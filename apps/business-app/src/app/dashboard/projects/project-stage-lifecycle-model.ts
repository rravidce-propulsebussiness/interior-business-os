import { z } from 'zod';
import {
  PROJECT_STAGE_LIFECYCLE_ACTIONS,
  PROJECT_STAGE_LIFECYCLE_MAX_VERSION,
  PROJECT_STAGE_LIFECYCLE_STATUSES,
  type ProjectStageLifecycleAccess,
  type ProjectStageLifecycleAction,
  type ProjectStageLifecycleForm,
  type ProjectStageLifecycleSource,
  type ProjectStageLifecycleTarget,
} from './project-stage-lifecycle-types';

export const projectStageLifecycleTargetSchema = z
  .object({
    stageId: z.uuid(),
    title: z
      .string()
      .max(2000)
      .refine((value) => {
        if (
          Array.from(value).some((character) => {
            const point = character.codePointAt(0)!;
            return point === 0 || (point >= 0xd800 && point <= 0xdfff);
          })
        )
          return false;
        // PostgreSQL btrim removes ASCII spaces; keep the original saved title.
        const length = Array.from(value.replace(/^ +| +$/g, '')).length;
        return length >= 3 && length <= 180;
      }),
    context: z
      .string()
      .length(69)
      .refine(
        (value) =>
          value[36] === ':' &&
          z.uuid().safeParse(value.slice(0, 36)).success &&
          value.slice(0, 36) === value.slice(0, 36).toLowerCase() &&
          /^[a-f0-9]{32}$/.test(value.slice(37)),
      ),
    version: z
      .number()
      .int()
      .min(0)
      .max(PROJECT_STAGE_LIFECYCLE_MAX_VERSION + 1),
    status: z.enum(PROJECT_STAGE_LIFECYCLE_STATUSES),
  })
  .strict();
export const projectStageLifecycleFormSchema = z
  .object({
    action: z.union([z.literal(''), z.enum(PROJECT_STAGE_LIFECYCLE_ACTIONS)]),
  })
  .strict();
export const projectStageLifecycleActionsSchema = z
  .array(z.enum(PROJECT_STAGE_LIFECYCLE_ACTIONS))
  .max(6)
  .refine((actions) => new Set(actions).size === actions.length);
const sourceSchema = projectStageLifecycleTargetSchema
  .extend({
    actions: projectStageLifecycleActionsSchema,
    blockers: z.array(z.string().max(1000)).max(100),
  })
  .strict();
const accessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();

export const projectStageLifecycleLabels: Record<
  ProjectStageLifecycleAction,
  string
> = {
  start: 'Start stage',
  pause: 'Pause stage',
  resume: 'Resume stage',
  submit_for_qc: 'Submit stage for QC',
  reopen: 'Reopen work for corrections',
  mark_complete: 'Mark site preparation complete',
};

export type ProjectStageLifecycleIndex = {
  projectId: string;
  organizationId: string;
  access: ProjectStageLifecycleAccess | null;
  sources: ReadonlyMap<string, ProjectStageLifecycleSource>;
  message: string;
};
export type ProjectStageLifecycleSelection = {
  projectId: string;
  target: ProjectStageLifecycleTarget;
  actions: readonly ProjectStageLifecycleAction[];
  blockers: readonly string[];
  submit: boolean;
  scope: string;
};

export function projectStageLifecycleIndex({
  projectId,
  organizationId,
  access,
  sources,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectStageLifecycleAccess | undefined;
  sources?: readonly ProjectStageLifecycleSource[] | undefined;
}): ProjectStageLifecycleIndex {
  const unavailable = (message: string): ProjectStageLifecycleIndex => ({
    projectId,
    organizationId,
    access: null,
    sources: new Map(),
    message,
  });
  if (
    !z.uuid().safeParse(projectId).success ||
    !z.uuid().safeParse(organizationId).success
  )
    return unavailable(
      'Reopen this exact project before reviewing stage commands.',
    );
  const grant = accessSchema.safeParse(access);
  const inventory = z.array(sourceSchema).max(2000).safeParse(sources);
  if (
    !grant.success ||
    !grant.data.complete ||
    !inventory.success ||
    new Set(inventory.data.map((source) => source.stageId)).size !==
      inventory.data.length
  )
    return unavailable(
      'Sync the complete current project before reviewing stage commands.',
    );
  return {
    projectId,
    organizationId,
    access: grant.data,
    sources: new Map(inventory.data.map((source) => [source.stageId, source])),
    message: '',
  };
}

export function selectProjectStageLifecycle(
  index: ProjectStageLifecycleIndex | null,
  projectId: string,
  stageId: string,
): ProjectStageLifecycleSelection | null {
  if (!index?.access?.complete || index.projectId !== projectId) return null;
  const source = index.sources.get(stageId);
  if (!source) return null;
  const { actions, blockers, ...target } = source;
  return {
    projectId,
    target,
    actions,
    blockers,
    submit:
      index.access.submit &&
      target.version <= PROJECT_STAGE_LIFECYCLE_MAX_VERSION &&
      !['completed', 'certified'].includes(target.status),
    scope: JSON.stringify([
      index.organizationId,
      projectId,
      source,
      index.access.submit,
    ]),
  };
}

export function sameProjectStageLifecycleTarget(
  a: ProjectStageLifecycleTarget,
  b: ProjectStageLifecycleTarget,
): boolean {
  return (
    a.stageId === b.stageId &&
    a.title === b.title &&
    a.context === b.context &&
    a.version === b.version &&
    a.status === b.status
  );
}

export type ProjectStageLifecycleView = {
  supported: true;
  projectId: string;
  token: string;
  target: ProjectStageLifecycleTarget;
  currentTarget: ProjectStageLifecycleTarget;
  values: ProjectStageLifecycleForm | null;
  currentValues: { action: '' };
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  actions: ProjectStageLifecycleAction[];
  canStartCurrent: boolean;
  canStartFresh: boolean;
};

export function canEditProjectStageLifecycle(
  view: ProjectStageLifecycleView | null,
  selection: ProjectStageLifecycleSelection | null,
): boolean {
  return Boolean(
    view &&
    selection?.submit &&
    !view.conflict &&
    view.status === 'draft' &&
    view.projectId === selection.projectId &&
    sameProjectStageLifecycleTarget(view.target, selection.target) &&
    sameProjectStageLifecycleTarget(view.currentTarget, selection.target) &&
    selection.actions.some((action) => view.actions.includes(action)),
  );
}

export function canSubmitProjectStageLifecycle(
  view: ProjectStageLifecycleView | null,
  selection: ProjectStageLifecycleSelection | null,
  form: ProjectStageLifecycleForm,
): boolean {
  return Boolean(
    form.action &&
    canEditProjectStageLifecycle(view, selection) &&
    selection?.actions.includes(form.action) &&
    view?.actions.includes(form.action) &&
    view.values?.action === form.action,
  );
}
