import { createHash } from 'node:crypto';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { APK_LIMIT, APK_TOKEN, apkName } from '../../../../lib/whatsapp-apk';

export const day = 24 * 60 * 60 * 1000;
export const prefix = 'whatsapp-apk-shares';
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');

export function storage() {
  return createOwnerProvisioningDatabase().storage.from('business-chat-files');
}
export type Store = ReturnType<typeof storage>;
type Metadata = { name: string; size: number; binding: string };

// Only the sender and the resulting message receive the random capability.
// Never use a client-provided filename, user ID or raw download token as a storage path.
export function directory(token: string) {
  const stamp = APK_TOKEN.exec(token)?.[1];
  if (!stamp || Date.now() < Number(stamp) || Date.now() >= Number(stamp) + day)
    return '';
  return prefix + '/' + stamp + '-' + digest(token);
}

export async function read(store: Store, path: string) {
  const { data, error } = await store.download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

export async function metadata(store: Store, path: string) {
  const bytes = await read(store, path);
  if (!bytes) return null;
  const info = JSON.parse(bytes.toString()) as Metadata;
  return typeof info.name === 'string' &&
    info.name &&
    apkName(info.name) === info.name &&
    Number.isSafeInteger(info.size) &&
    info.size > 0 &&
    info.size <= APK_LIMIT
    ? info
    : null;
}

export function apkBinding(
  userId: string,
  organizationId: string,
  line: string,
  to: string,
  name: string,
  size: number,
) {
  return digest(JSON.stringify([userId, organizationId, line, to, name, size]));
}

// An upload is valid only for the original sender and conversation. Use
// immutable storage metadata for the filename and size shown to the customer.
export async function readyApk(
  upload: string,
  userId: string,
  organizationId: string,
  line: string,
  to: string,
) {
  const root = directory(upload);
  if (!root) return null;
  const info = await metadata(storage(), root + '/ready');
  if (
    !info ||
    info.binding !==
      apkBinding(userId, organizationId, line, to, info.name, info.size)
  )
    return null;
  return { name: info.name, size: info.size };
}
