import {
  readAttachmentMetadata,
  type AttachmentOwner,
} from '../platform/attachment-metadata.ts';

export function documentFile(
  value: unknown,
  id: string,
  owner: AttachmentOwner,
) {
  const file = readAttachmentMetadata(value, owner);
  return file?.id === id ? file : null;
}
