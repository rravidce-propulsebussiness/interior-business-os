import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import { projectStageFieldSourceSchema } from './project-stage-field-schema';
import { projectStageQcPhotoSchema } from './project-stage-qc-schema';
import { sameProjectStageQcPhoto } from './project-stage-qc-model';
import {
  PROJECT_STAGE_FIELD_MAX_PHOTOS,
  PROJECT_STAGE_FIELD_MAX_SOURCES,
  type ProjectStageFieldAccess,
  type ProjectStageFieldPhoto,
  type ProjectStageFieldSource,
} from './project-stage-field-types';
import type { SiteRow, WorkspaceData } from './project-v2-data';
const unavailable =
  'Current field work, check identities and evidence could not be confirmed.';
const contextSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    can_upload: z.boolean(),
    sources: z
      .array(projectStageFieldSourceSchema)
      .max(PROJECT_STAGE_FIELD_MAX_SOURCES),
    photos: z
      .array(projectStageQcPhotoSchema)
      .max(PROJECT_STAGE_FIELD_MAX_PHOTOS),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectStageFieldContext = {
  access: ProjectStageFieldAccess;
  sources: ProjectStageFieldSource[];
  photos: ProjectStageFieldPhoto[];
  reason: string | null;
};
const key = (s: { stageId: string; kind: string; index: number }) =>
  s.stageId + ':' + s.kind + ':' + s.index;
export function parseProjectStageFieldContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectStageFieldContext {
  const parsed = contextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw Error(unavailable);
  const d = parsed.data;
  if (
    new Set(d.sources.map(key)).size !== d.sources.length ||
    new Set(d.photos.map((p) => p.mediaId)).size !== d.photos.length ||
    (!d.complete &&
      (d.can_submit ||
        d.can_upload ||
        !d.reason ||
        d.sources.length ||
        d.photos.length)) ||
    (!d.can_submit && (d.can_upload || d.sources.length || d.photos.length)) ||
    (d.complete && d.reason !== null) ||
    d.sources.some(
      (s) =>
        s.photo && !d.photos.some((p) => sameProjectStageQcPhoto(p, s.photo!)),
    )
  )
    throw Error(unavailable);
  const stages = new Map<string, string>();
  for (const source of d.sources) {
    const scope = JSON.stringify([
      source.stageTitle,
      source.context,
      source.version,
      source.stageStatus,
    ]);
    if (stages.has(source.stageId) && stages.get(source.stageId) !== scope)
      throw Error(unavailable);
    stages.set(source.stageId, scope);
  }
  return {
    access: {
      schemaVersion: 1,
      complete: d.complete,
      submit: d.can_submit,
      upload: d.can_upload,
    },
    sources: d.sources.sort((a, b) => key(a).localeCompare(key(b))),
    photos: d.photos.sort((a, b) => a.mediaId.localeCompare(b.mediaId)),
    reason: d.reason,
  };
}
export async function loadProjectStageFieldContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectStageFieldContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  const { client } = await pageServices();
  const response = await client.rpc('project_stage_field_context', {
    p_org: organizationId,
    p_project: projectId,
  });
  if (response.error?.code === '42501')
    return {
      access: {
        schemaVersion: 1,
        complete: false,
        submit: false,
        upload: false,
      },
      sources: [],
      photos: [],
      reason: unavailable,
    };
  if (response.error) throw Error(unavailable);
  return parseProjectStageFieldContext(
    response.data,
    organizationId,
    projectId,
  );
}
export function coherentProjectStageFieldSources(
  data: Pick<
    WorkspaceData,
    'stages' | 'stageExecution' | 'stageProgress' | 'site' | 'flow'
  >,
  context: ProjectStageFieldContext,
): ProjectStageFieldSource[] {
  if (!context.access.complete) return [];
  const allowed = Boolean(
    data.site &&
    (data.site.canManage ||
      ['manager', 'site_engineer', 'quality_inspector'].includes(
        data.site.role,
      )),
  );
  if (context.access.submit !== allowed) throw Error(unavailable);
  const stages = new Map(data.stages.map((s) => [s.id, s]));
  const execution = new Map(
    data.stageExecution.map((e) => [e.stageId, e.status]),
  );
  const work = new Map(
    data.stageProgress.work.map((w) => [
      String(w.stage_id) + ':' + String(w.index),
      w,
    ]),
  );
  const optional = new Map(
    data.flow.optional.map((o) => [o.stageId + ':' + o.index, o]),
  );
  const checks = [...(data.site?.checks ?? []), ...data.stageProgress.checks];
  if (
    stages.size !== data.stages.length ||
    execution.size !== data.stageExecution.length ||
    work.size !== data.stageProgress.work.length ||
    optional.size !== data.flow.optional.length
  )
    throw Error(unavailable);
  for (const source of context.sources) {
    const stage = stages.get(source.stageId);
    const identity = source.stageId + ':' + source.index;
    if (
      !stage ||
      stage.title !== source.stageTitle ||
      (execution.get(source.stageId) ?? 'not_started') !== source.stageStatus ||
      (source.kind === 'check'
        ? stage.inspectionTopics[source.index]
        : source.index < 1000
          ? stage.activities[source.index]
          : optional.get(identity)?.title) !== source.title
    )
      throw Error(unavailable);
    if (source.kind === 'check') {
      // Site registers have bounded windows. The exact source may bind an older
      // canonical row; any independently projected row still has to agree.
      const rows = checks.filter((row) => row.id === source.recordId);
      if (
        rows.some(
          (row) =>
            row.status !== source.status ||
            (row.photo_id !== source.photo?.mediaId &&
              !(row.photo_id == null && source.photo === null)) ||
            typeof row.title !== 'string' ||
            row.title.trim().toLowerCase() !==
              source.title.trim().toLowerCase() ||
            ('checked_by' in row && row.checked_by !== source.actorId) ||
            ('notes' in row && (row.notes ?? '') !== source.currentValues.note),
        )
      )
        throw Error(unavailable);
    } else {
      const row = work.get(identity);
      if (
        (row?.status ?? 'pending') !== source.status ||
        (row?.photo_id ?? null) !== (source.photo?.mediaId ?? null) ||
        (row?.assignee_id ?? null) !== source.assigneeId ||
        (row && 'updated_by' in row && row.updated_by !== source.actorId) ||
        (source.kind === 'activity' &&
          row &&
          'notes' in row &&
          (row.notes ?? '') !== source.currentValues.note) ||
        (source.kind === 'work' &&
          row &&
          (('assigned_crew' in row &&
            (row.assigned_crew ?? '') !== source.currentValues.crew) ||
            ('measurements' in row &&
              JSON.stringify(row.measurements ?? []) !==
                JSON.stringify(source.currentValues.measurements))))
      )
        throw Error(unavailable);
    }
  }
  if (allowed) {
    const inventory = new Set(context.sources.map(key));
    for (const stage of data.stages) {
      for (let i = 0; i < stage.activities.length; i++)
        for (const kind of ['work', 'activity'])
          if (!inventory.has(key({ stageId: stage.id, kind, index: i })))
            throw Error(unavailable);
      for (let i = 0; i < stage.inspectionTopics.length; i++)
        if (!inventory.has(key({ stageId: stage.id, kind: 'check', index: i })))
          throw Error(unavailable);
    }
    for (const item of data.flow.optional)
      if (
        !inventory.has(
          key({ stageId: item.stageId, kind: 'work', index: item.index }),
        )
      )
        throw Error(unavailable);
  }
  return context.sources;
}
export function coherentProjectStageFieldPhotos(
  media: readonly SiteRow[],
  context: ProjectStageFieldContext,
): ProjectStageFieldPhoto[] {
  if (!context.access.complete || !context.access.submit) return [];
  const current = new Map(media.map((p) => [p.id, p]));
  if (
    current.size !== media.length ||
    context.photos.some((photo) => {
      const row = current.get(photo.mediaId);
      return row
        ? row.filename !== photo.filename || row.mime !== photo.mime
        : !context.sources.some(
            (source) =>
              source.photo && sameProjectStageQcPhoto(source.photo, photo),
          );
    })
  )
    throw Error(unavailable);
  return context.photos;
}
