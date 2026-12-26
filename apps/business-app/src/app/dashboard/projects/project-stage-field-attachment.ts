import { z } from 'zod';
import { openProjectStageFieldAttachmentChannel } from '../phone-editor';
import {
  projectStageQcUploadFilename,
  projectStageQcUploadSchema,
} from './project-stage-qc-schema';
import {
  projectStageFieldAttachmentSchema,
  projectStageFieldHashSchema,
  projectStageFieldIdentitySchema,
  type ProjectStageFieldIdentity,
} from './project-stage-field-native';
import type { ProjectStageFieldAttachment } from './project-stage-field-model';

export const PROJECT_STAGE_FIELD_CHUNK = 192 * 1024;
type Channel = ReturnType<typeof openProjectStageFieldAttachmentChannel>;
export async function projectStageFieldFile(file: File) {
  if (
    !file.size ||
    file.size > 8388608 ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  )
    throw Error('Choose one JPEG, PNG or WebP field photograph up to 8 MB.');
  const name = file.name;
  if (
    !name ||
    name.length > 1024 ||
    Array.from(name).some((c) => {
      const point = c.codePointAt(0)!;
      return point === 0 || (point >= 0xd800 && point <= 0xdfff);
    })
  )
    throw Error(
      'The photograph name could not be retained exactly. Rename the file before choosing it.',
    );
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size)
    throw Error(
      'The chosen photograph is incomplete. Keep the previous evidence for review.',
    );
  const sha256 = await projectStageFieldDigest(bytes);
  const photo = projectStageQcUploadSchema.parse({
    kind: 'upload',
    filename: projectStageQcUploadFilename(name),
    mime: file.type,
    byteSize: file.size,
    sha256,
  });
  return { name, photo, file };
}
export async function projectStageFieldDigest(
  bytes: ArrayBuffer,
): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
}
export async function projectStageFieldFilePart(
  file: File,
  part: number,
): Promise<string> {
  const bytes = new Uint8Array(
    await file
      .slice(
        part * PROJECT_STAGE_FIELD_CHUNK,
        (part + 1) * PROJECT_STAGE_FIELD_CHUNK,
      )
      .arrayBuffer(),
  );
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192)
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(binary);
}
const base64 = z
  .string()
  .min(4)
  .max((PROJECT_STAGE_FIELD_CHUNK * 4) / 3)
  .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
const partSchema = projectStageFieldIdentitySchema
  .extend({
    supported: z.literal(true),
    upload: z.uuid(),
    part: z.number().int().min(0).max(42),
    data: base64,
  })
  .strict();

/** Preview bytes are obtained only through the native source/archive proof.
 * Generic attachment APIs cannot read an isolated field photograph. */
export async function readProjectStageFieldAttachment(
  identity: ProjectStageFieldIdentity,
  attachment: ProjectStageFieldAttachment,
  archive?: string,
  channel: Channel = openProjectStageFieldAttachmentChannel(),
): Promise<File> {
  const pinned = projectStageFieldIdentitySchema.parse(identity);
  const original = projectStageFieldAttachmentSchema.parse(attachment);
  const copy =
    archive === undefined
      ? undefined
      : projectStageFieldHashSchema.parse(archive);
  if (!original.complete)
    throw Error(
      'This photograph is only partly saved. Reselect the same file to finish retaining it.',
    );
  const buffers: ArrayBuffer[] = [];
  for (
    let start = 0;
    start < original.photo.byteSize;
    start += PROJECT_STAGE_FIELD_CHUNK
  ) {
    const part = start / PROJECT_STAGE_FIELD_CHUNK;
    const parsed = partSchema.safeParse(
      await channel.exchange({
        action: 'read',
        ...pinned,
        upload: original.key,
        part,
        ...(copy === undefined ? {} : { archive: copy }),
      }),
    );
    if (
      !parsed.success ||
      parsed.data.projectId !== pinned.projectId ||
      parsed.data.stageId !== pinned.stageId ||
      parsed.data.kind !== pinned.kind ||
      parsed.data.index !== pinned.index ||
      parsed.data.upload !== original.key ||
      parsed.data.part !== part
    )
      throw Error(
        'The original field photograph could not be verified. Its saved bytes remain retained.',
      );
    const bytes = Uint8Array.from(atob(parsed.data.data), (c) =>
      c.charCodeAt(0),
    );
    if (
      bytes.byteLength !==
      Math.min(PROJECT_STAGE_FIELD_CHUNK, original.photo.byteSize - start)
    )
      throw Error(
        'The original field photograph is incomplete. Its saved bytes remain retained.',
      );
    buffers.push(bytes.buffer);
  }
  const file = new File(buffers, original.name, { type: original.photo.mime });
  if (
    file.size !== original.photo.byteSize ||
    (await projectStageFieldDigest(await file.arrayBuffer())) !==
      original.photo.sha256
  )
    throw Error(
      'The retained photograph does not match its original evidence descriptor. Keep both copies for review.',
    );
  return file;
}
