import { z } from 'zod';
import { openCompanySettingsAttachmentChannel } from '../phone-editor';
import {
  companySettingsAttachmentSchema,
  companySettingsHashSchema,
  companySettingsIdentitySchema,
  companySettingsImageFieldSchema,
  type CompanySettingsIdentity,
} from './company-settings-native';
import type {
  CompanySettingsAttachment,
  CompanySettingsImageField,
} from './company-settings-types';
export const COMPANY_SETTINGS_CHUNK = 192 * 1024;
export async function companySettingsDigest(
  bytes: ArrayBuffer,
): Promise<string> {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (v) => v.toString(16).padStart(2, '0'),
  ).join('');
}
export async function companySettingsImageFile(file: File) {
  const descriptor = companySettingsAttachmentSchema.parse({
    key: crypto.randomUUID(),
    name: file.name,
    mime: file.type,
    byteSize: file.size,
    sha256: '0'.repeat(64),
    bytes: 0,
    complete: false,
    preparedHash: null,
  });
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== descriptor.byteSize)
    throw Error(
      'The selected image is incomplete. Keep the original file and choose it again.',
    );
  return { ...descriptor, sha256: await companySettingsDigest(bytes) };
}
function encoded(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export async function companySettingsImagePart(
  file: File,
  part: number,
): Promise<string> {
  return encoded(
    new Uint8Array(
      await file
        .slice(
          part * COMPANY_SETTINGS_CHUNK,
          (part + 1) * COMPANY_SETTINGS_CHUNK,
        )
        .arrayBuffer(),
    ),
  );
}
const partSchema = companySettingsIdentitySchema
  .extend({
    supported: z.literal(true),
    field: companySettingsImageFieldSchema,
    upload: z.uuid(),
    part: z.number().int().min(0).max(61),
    data: z
      .string()
      .min(4)
      .max((COMPANY_SETTINGS_CHUNK * 4) / 3)
      .regex(
        /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
      ),
  })
  .strict();
export async function readCompanySettingsImage(
  identity: CompanySettingsIdentity,
  field: CompanySettingsImageField,
  attachment: CompanySettingsAttachment,
  archive?: string,
  channel = openCompanySettingsAttachmentChannel(),
): Promise<File> {
  const pinned = companySettingsIdentitySchema.parse(identity),
    selected = companySettingsImageFieldSchema.parse(field);
  const original = companySettingsAttachmentSchema.parse(attachment),
    copy =
      archive === undefined
        ? undefined
        : companySettingsHashSchema.parse(archive);
  if (!original.complete)
    throw Error(
      'The original image is partly saved. Reselect the same file to finish its import.',
    );
  const buffers: ArrayBuffer[] = [];
  for (
    let start = 0;
    start < original.byteSize;
    start += COMPANY_SETTINGS_CHUNK
  ) {
    const part = start / COMPANY_SETTINGS_CHUNK;
    const parsed = partSchema.safeParse(
      await channel.exchange({
        action: 'read',
        ...pinned,
        field: selected,
        upload: original.key,
        part,
        ...(copy === undefined ? {} : { archive: copy }),
      }),
    );
    if (
      !parsed.success ||
      parsed.data.organizationId !== pinned.organizationId ||
      parsed.data.key !== pinned.key ||
      parsed.data.field !== selected ||
      parsed.data.upload !== original.key ||
      parsed.data.part !== part
    )
      throw Error(
        'The original image could not be confirmed. Its saved bytes remain retained.',
      );
    const bytes = Uint8Array.from(atob(parsed.data.data), (c) =>
      c.charCodeAt(0),
    );
    if (
      bytes.length !==
        Math.min(COMPANY_SETTINGS_CHUNK, original.byteSize - start) ||
      encoded(bytes) !== parsed.data.data
    ) {
      throw Error(
        'The saved image is incomplete. Its original bytes remain retained.',
      );
    }
    buffers.push(bytes.buffer);
  }
  const file = new File(buffers, original.name, { type: original.mime });
  if (
    file.size !== original.byteSize ||
    (await companySettingsDigest(await file.arrayBuffer())) !== original.sha256
  )
    throw Error(
      'The saved image does not match its original descriptor. Keep both copies for review.',
    );
  return file;
}
