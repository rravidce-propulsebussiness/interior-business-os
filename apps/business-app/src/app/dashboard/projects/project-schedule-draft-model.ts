import { z } from 'zod';
import {
  PROJECT_SCHEDULE_KINDS,
  PROJECT_SCHEDULE_MAX_VERSION,
  type ProjectScheduleAccess,
  type ProjectScheduleForm,
  type ProjectScheduleSource,
  type ProjectScheduleTarget,
} from './project-schedule-types';

const calendarInput = z.union([z.literal(''), z.iso.date()]);
const formSchema = z
  .object({
    planned_start: calendarInput,
    planned_finish: calendarInput,
    note: z.string().max(500),
  })
  .strict();
const accessSchema = z
  .object({
    schemaVersion: z.literal(1),
    complete: z.boolean(),
    submit: z.boolean(),
  })
  .strict();
const sourceSchema = z
  .object({
    id: z.string(),
    stageId: z.uuid(),
    kind: z.enum(PROJECT_SCHEDULE_KINDS),
    index: z.number().int().min(0).max(49),
    title: z.string().min(2).max(180),
    version: z.number().int().min(0).max(PROJECT_SCHEDULE_MAX_VERSION),
    plannedStart: z.iso.date().nullable(),
    plannedFinish: z.iso.date().nullable(),
    note: z.string().max(500),
  })
  .strict()
  .refine(
    (source) =>
      source.id === projectScheduleId(source) &&
      source.title === source.title.trim() &&
      (source.version === 0
        ? source.plannedStart === null &&
          source.plannedFinish === null &&
          source.note === ''
        : source.plannedStart !== null &&
          source.plannedFinish !== null &&
          source.plannedFinish >= source.plannedStart),
  );

export type ProjectScheduleIndex = {
  projectId: string;
  organizationId: string;
  access: ProjectScheduleAccess | null;
  sources: ReadonlyMap<string, ProjectScheduleSource>;
  message: string;
};
export type ProjectScheduleSelection = {
  source: ProjectScheduleSource;
  target: ProjectScheduleTarget;
  scope: string;
  submit: boolean;
};
export type ProjectScheduleActivation = ProjectScheduleSelection & {
  seed: ProjectScheduleForm;
};

export function projectScheduleId(
  value: Pick<ProjectScheduleSource, 'stageId' | 'kind' | 'index'>,
): string {
  return value.stageId + ':' + value.kind + ':' + value.index;
}

/** Only an explicit complete inventory can establish a version-zero source. */
export function projectScheduleIndex({
  projectId,
  organizationId,
  access,
  sources,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectScheduleAccess | undefined;
  sources?: readonly ProjectScheduleSource[] | undefined;
}): ProjectScheduleIndex {
  const unavailable = (message: string): ProjectScheduleIndex => ({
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
    return unavailable('Refresh this project before reviewing saved dates.');
  const grant = accessSchema.safeParse(access);
  if (!grant.success || !grant.data.complete || !Array.isArray(sources))
    return unavailable(
      'A complete project sync is required before reviewing or saving planned dates.',
    );
  const rows = z.array(sourceSchema).max(11999).safeParse(sources);
  if (
    !rows.success ||
    new Set(rows.data.map((source) => source.id)).size !== rows.data.length
  )
    return unavailable(
      'The saved schedule sources need review. Refresh the project before editing dates.',
    );
  return {
    projectId,
    organizationId,
    access: grant.data,
    sources: new Map(rows.data.map((source) => [source.id, source])),
    message: '',
  };
}

export function selectProjectSchedule(
  index: ProjectScheduleIndex | null,
  target: Omit<ProjectScheduleTarget, 'version'>,
): ProjectScheduleSelection | null {
  if (!index?.access?.complete || index.projectId !== target.projectId)
    return null;
  const source = index.sources.get(projectScheduleId(target));
  if (!source || source.title !== target.title) return null;
  const selected = {
    projectId: index.projectId,
    stageId: source.stageId,
    kind: source.kind,
    index: source.index,
    title: source.title,
    version: source.version,
  };
  return {
    source,
    target: selected,
    submit:
      index.access.submit && source.version < PROJECT_SCHEDULE_MAX_VERSION,
    scope: JSON.stringify([
      index.organizationId,
      selected,
      source.plannedStart,
      source.plannedFinish,
      source.note,
      index.access.submit,
    ]),
  };
}

export function projectScheduleSeed(
  source: ProjectScheduleSource,
  baselineStart: string,
  baselineFinish: string,
): ProjectScheduleForm {
  return decodeProjectScheduleForm({
    planned_start: source.version === 0 ? baselineStart : source.plannedStart,
    planned_finish:
      source.version === 0 ? baselineFinish : source.plannedFinish,
    note: source.note,
  });
}

export function decodeProjectScheduleForm(value: unknown): ProjectScheduleForm {
  const parsed = formSchema.safeParse(value);
  if (!parsed.success)
    throw Error(
      'These saved dates need review. Their original values remain on this phone.',
    );
  return parsed.data;
}

export function sameProjectScheduleTarget(
  a: ProjectScheduleTarget,
  b: ProjectScheduleTarget,
): boolean {
  return (
    a.projectId === b.projectId &&
    a.stageId === b.stageId &&
    a.kind === b.kind &&
    a.index === b.index &&
    a.title === b.title
  );
}

export type ProjectScheduleReview = {
  scope: string;
  target: ProjectScheduleTarget;
  acknowledged: string | null;
  pristine: string | null;
  failed: boolean;
  busy: boolean;
  pendingWrites: number;
  held: boolean;
  view: {
    version: number;
    currentVersion: number;
    target: ProjectScheduleTarget;
    status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
    conflict: boolean;
    canStartCurrent: boolean;
    canStartFresh: boolean;
  };
};

function reviewedSchedule(
  entry: ProjectScheduleReview | null,
  selection: ProjectScheduleSelection | null,
  formKey: string,
): entry is ProjectScheduleReview {
  return Boolean(
    entry &&
    selection &&
    !entry.failed &&
    !entry.busy &&
    entry.pendingWrites === 0 &&
    (entry.acknowledged === formKey ||
      (entry.acknowledged === null &&
        entry.pristine === formKey &&
        entry.view.status === 'draft')) &&
    entry.target.projectId === selection.target.projectId &&
    projectScheduleId(entry.target) === projectScheduleId(selection.target),
  );
}

/** Inspection is read-only, including for an immutable uncertain submission. */
export function canReviewProjectSchedule(
  entry: ProjectScheduleReview | null,
  selection: ProjectScheduleSelection | null,
  formKey: string,
): boolean {
  return (
    reviewedSchedule(entry, selection, formKey) &&
    (entry.scope !== selection?.scope ||
      entry.held ||
      entry.view.status !== 'draft' ||
      entry.view.conflict)
  );
}

/** Metadata may overtake the first locked READ. Only the unchanged initial
 * seed may explicitly open another session; no native copy is modified. */
export function canReviewUnopenedProjectSchedule(
  activation: ProjectScheduleActivation | null,
  selection: ProjectScheduleSelection | null,
  formKey: string,
): boolean {
  return Boolean(
    activation &&
    selection &&
    activation.scope !== selection.scope &&
    activation.target.projectId === selection.target.projectId &&
    projectScheduleId(activation.target) ===
      projectScheduleId(selection.target) &&
    JSON.stringify(activation.seed) === formKey,
  );
}

export function canRestartProjectSchedule(
  entry: ProjectScheduleReview | null,
  selection: ProjectScheduleSelection | null,
  formKey: string,
  fresh: boolean,
): boolean {
  return Boolean(
    reviewedSchedule(entry, selection, formKey) &&
    selection?.submit &&
    entry.acknowledged === formKey &&
    entry.scope === selection.scope &&
    entry.target.version === selection.target.version &&
    entry.view.currentVersion === selection.target.version &&
    entry.view.version < selection.target.version &&
    sameProjectScheduleTarget(entry.view.target, selection.target) &&
    (fresh
      ? entry.view.canStartFresh === true && entry.view.status === 'draft'
      : entry.view.canStartCurrent === true && entry.view.status === 'done'),
  );
}
