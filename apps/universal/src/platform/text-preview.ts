import type { LocalAttachment } from './device-types.ts';

export function supportsTextPreview(file: LocalAttachment) {
  return file.mimeType === 'text/plain' || file.mimeType === 'text/csv';
}

export async function textPreview(
  file: LocalAttachment,
  read: (file: LocalAttachment) => Promise<Uint8Array>,
  check: () => void,
) {
  check();
  if (!supportsTextPreview(file)) throw Error('Unsupported preview');
  const bytes = await read(file);
  check();
  if (bytes.length !== file.byteLength) throw Error('Invalid file length');
  // Bound rendering even for a multi-megabyte CSV. Keep UTF-8 characters intact.
  let end = Math.min(bytes.length, 32768);
  while (end && end < bytes.length && (bytes[end]! & 192) === 128) end--;
  const text = new TextDecoder().decode(bytes.subarray(0, end));
  return { text, truncated: end < bytes.length };
}
