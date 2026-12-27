import { sameScope } from '../data/outbox.ts';
import type { LocalAttachment } from './device-types.ts';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_TYPES = Object.freeze([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'text/plain',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function safeAttachmentName(value: string): string {
  const name = String(value)
    .normalize('NFC')
    .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, 160);
  return !name || /^\.+$/.test(name) ? 'attachment' : name;
}

export type AttachmentOwner = Pick<LocalAttachment, 'scope' | 'mode'>;

export function readAttachmentMetadata(
  value: unknown,
  owner: AttachmentOwner,
): LocalAttachment | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const file = value as Partial<LocalAttachment>;
  if (
    file.version !== 1 ||
    typeof file.id !== 'string' ||
    !uuid.test(file.id) ||
    !file.scope ||
    !sameScope(file.scope, owner.scope) ||
    file.mode !== owner.mode ||
    typeof file.name !== 'string' ||
    safeAttachmentName(file.name) !== file.name ||
    typeof file.mimeType !== 'string' ||
    !ALLOWED_ATTACHMENT_TYPES.includes(file.mimeType) ||
    typeof file.byteLength !== 'number' ||
    !Number.isSafeInteger(file.byteLength) ||
    file.byteLength < 1 ||
    file.byteLength > MAX_ATTACHMENT_BYTES
  )
    return null;
  return file as LocalAttachment;
}
