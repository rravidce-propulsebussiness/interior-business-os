import type { LocalAttachment } from '../platform/device-types.ts';

type Owner = Pick<LocalAttachment, 'scope' | 'mode'>;

export function documentFile(
  value: unknown,
  id: string,
  owner: Owner,
): LocalAttachment | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const file = value as Partial<LocalAttachment>;
  if (
    file.version !== 1 ||
    !id ||
    file.id !== id ||
    file.mode !== owner.mode ||
    file.scope?.userId !== owner.scope.userId ||
    file.scope?.organizationId !== owner.scope.organizationId ||
    typeof file.name !== 'string' ||
    !file.name.trim() ||
    typeof file.mimeType !== 'string' ||
    !file.mimeType.trim() ||
    typeof file.byteLength !== 'number' ||
    !Number.isSafeInteger(file.byteLength) ||
    file.byteLength < 0
  )
    return null;
  return file as LocalAttachment;
}
