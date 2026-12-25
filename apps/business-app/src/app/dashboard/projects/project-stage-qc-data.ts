import 'server-only';
import { pageServices } from '@business-os/auth/server';
import { z } from 'zod';
import {
  projectStageQcPhotoSchema,
  projectStageQcSourceSchema,
} from './project-stage-qc-schema';
import {
  PROJECT_STAGE_QC_MAX_PHOTOS,
  PROJECT_STAGE_QC_MAX_SOURCES,
  type ProjectStageQcAccess,
  type ProjectStageQcPhoto,
  type ProjectStageQcSource,
} from './project-stage-qc-types';
import type { SiteRow, WorkspaceData } from './project-v2-data';

const unavailable =
  'Current on-site QC sources and photo identities could not be confirmed.';
const contextSchema = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    complete: z.boolean(),
    can_submit: z.boolean(),
    can_upload: z.boolean(),
    sources: z
      .array(projectStageQcSourceSchema)
      .max(PROJECT_STAGE_QC_MAX_SOURCES),
    photos: z.array(projectStageQcPhotoSchema).max(PROJECT_STAGE_QC_MAX_PHOTOS),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict();
export type ProjectStageQcContext = {
  access: ProjectStageQcAccess;
  sources: ProjectStageQcSource[];
  photos: ProjectStageQcPhoto[];
  reason: string | null;
};
export function parseProjectStageQcContext(
  value: unknown,
  organizationId: string,
  projectId: string,
): ProjectStageQcContext {
  const parsed = contextSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.organization_id !== organizationId ||
    parsed.data.project_id !== projectId
  )
    throw new Error(unavailable);
  const data = parsed.data;
  if (
    new Set(data.sources.map((s) => s.stageId + ':' + s.index)).size !==
      data.sources.length ||
    new Set(data.photos.map((p) => p.mediaId)).size !== data.photos.length ||
    (!data.complete && (data.can_submit || data.can_upload || !data.reason)) ||
    (!data.can_submit &&
      (data.can_upload || data.sources.length > 0 || data.photos.length > 0)) ||
    (data.complete && data.reason !== null)
  )
    throw new Error(unavailable);
  return {
    access: {
      schemaVersion: 1,
      complete: data.complete,
      submit: data.can_submit,
      upload: data.can_upload,
    },
    sources: data.sources.sort(
      (a, b) => a.stageId.localeCompare(b.stageId) || a.index - b.index,
    ),
    photos: data.photos.sort((a, b) => a.mediaId.localeCompare(b.mediaId)),
    reason: data.reason,
  };
}
export async function loadProjectStageQcContext(
  organizationId: string,
  projectId: string,
): Promise<ProjectStageQcContext> {
  if (
    !z.uuid().safeParse(organizationId).success ||
    !z.uuid().safeParse(projectId).success
  )
    throw new Error(unavailable);
  const { client } = await pageServices();
  const response = await client.rpc('construction_stage_qc_context', {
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
  if (response.error) throw new Error(unavailable);
  return parseProjectStageQcContext(response.data, organizationId, projectId);
}
export function coherentProjectStageQcSources(
  data: Pick<WorkspaceData, 'stages' | 'stageExecution' | 'site' | 'stageQc'>,
  context: ProjectStageQcContext,
): ProjectStageQcSource[] {
  if (!context.access.complete) return [];
  if (context.access.submit !== data.stageQc.canReview)
    throw new Error(unavailable);
  const stages = new Map(data.stages.map((s) => [s.id, s]));
  const execution = new Map(
    data.stageExecution.map((e) => [e.stageId, e.status]),
  );
  const checks = data.site?.checks ?? [];
  const field = new Map(checks.map((c) => [c.id, c]));
  if (
    stages.size !== data.stages.length ||
    execution.size !== data.stageExecution.length ||
    field.size !== checks.length
  )
    throw new Error(unavailable);
  const normalized = (value: string) =>
    value.replace(/^ +| +$/g, '').toLowerCase();
  if (
    context.sources.some((source) => {
      const stage = stages.get(source.stageId);
      if (
        !stage ||
        stage.title !== source.stageTitle ||
        stage.inspectionTopics[source.index] !== source.title ||
        execution.get(source.stageId) !== source.status
      )
        return true;
      // The canonical QC source owns the latest matching field-check identity.
      // The rich site register has a finite window; absent rows never fabricate
      // status/actor defaults. Any independently projected row must agree.
      const row = field.get(source.fieldCheckId);
      return (
        row !== undefined &&
        (typeof row.title !== 'string' ||
          normalized(row.title) !== normalized(source.title) ||
          row.status !== source.fieldStatus ||
          ('checked_by' in row && row.checked_by !== source.fieldActor))
      );
    })
  )
    throw new Error(unavailable);
  return context.sources;
}
export function coherentProjectStageQcPhotos(
  media: readonly SiteRow[],
  context: ProjectStageQcContext,
): ProjectStageQcPhoto[] {
  if (!context.access.complete || !context.access.submit) return [];
  const current = new Map(media.map((p) => [p.id, p]));
  if (
    current.size !== media.length ||
    context.photos.some((photo) => {
      const row = current.get(photo.mediaId);
      return !row || row.filename !== photo.filename || row.mime !== photo.mime;
    })
  )
    throw new Error(unavailable);
  return context.photos;
}
