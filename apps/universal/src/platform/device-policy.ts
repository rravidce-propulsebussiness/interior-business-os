import { sameScope } from '../data/outbox.ts';
import { assertWorkspaceOptions } from '../data/workspace-core.ts';
import { createWorkspaceAuthorityBoundary } from '../data/workspace-authority.ts';
import type {
  DeviceServiceOptions,
  DocumentSection,
  DocumentSpec,
  LocalAttachment,
} from './device-types.ts';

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

export function createDeviceScope(options: DeviceServiceOptions) {
  assertWorkspaceOptions(options);
  const scope = Object.freeze({ ...options.scope });
  const access = Object.freeze({ ...options.access });
  const authority = createWorkspaceAuthorityBoundary({
    ...options,
    scope,
    access,
  });
  let closed = false;
  const check = (
    _permission: 'workspace:read' | 'workspace:draft' = 'workspace:read',
  ) => {
    void _permission;
    if (closed) throw new Error('Device workspace scope is closed');
    try {
      authority.assertCurrent();
    } catch (error) {
      closed = true;
      throw error;
    }
    if (access.kind === 'verified') {
      throw new Error(
        'No verified device, attachment or export capability has been admitted',
      );
    }
  };
  return {
    scope,
    mode: access.kind,
    check,
    close: () => {
      closed = true;
    },
  };
}
export type DeviceScope = ReturnType<typeof createDeviceScope>;

export function normalizePhoneNumber(value: string): string {
  if (
    typeof value !== 'string' ||
    value.length > 64 ||
    !/^[+\d\s().-]+$/.test(value)
  ) {
    throw new Error(
      'Enter a phone number containing digits and an optional country prefix',
    );
  }
  const number = value.replace(/[\s().-]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(number))
    throw new Error('Phone number must contain 7 to 15 digits');
  return number;
}

export function safeAttachmentName(value: string): string {
  const name = String(value)
    .normalize('NFC')
    .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, 160);
  return !name || /^\.+$/.test(name) ? 'attachment' : name;
}

export function validateAttachment(
  attachment: LocalAttachment,
  owner: DeviceScope,
): void {
  owner.check();
  if (
    !attachment ||
    attachment.version !== 1 ||
    !uuid.test(attachment.id) ||
    !attachment.scope ||
    !sameScope(attachment.scope, owner.scope) ||
    attachment.mode !== owner.mode ||
    typeof attachment.name !== 'string' ||
    safeAttachmentName(attachment.name) !== attachment.name ||
    !ALLOWED_ATTACHMENT_TYPES.includes(attachment.mimeType) ||
    !Number.isSafeInteger(attachment.byteLength) ||
    attachment.byteLength < 1 ||
    attachment.byteLength > MAX_ATTACHMENT_BYTES
  ) {
    throw new Error(
      'Invalid attachment or attachment belongs to a different workspace',
    );
  }
}

export function attachmentAdditionalData(
  attachment: LocalAttachment,
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify([
      'business-os-attachment-v1',
      attachment.mode,
      attachment.scope.userId,
      attachment.scope.organizationId,
      attachment.id,
      attachment.name,
      attachment.mimeType,
      attachment.byteLength,
    ]),
  );
}

export function validateAttachmentBytes(
  bytes: Uint8Array,
  mimeType: string,
): void {
  if (!ALLOWED_ATTACHMENT_TYPES.includes(mimeType))
    throw new Error('This attachment type is not supported');
  if (!bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES)
    throw new Error('Attachments must be between 1 byte and 10 MB');
  if (
    mimeType === 'application/pdf' &&
    String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-'
  ) {
    throw new Error('The selected file is not a PDF document');
  }
}

export function attachmentExtension(mimeType: string): string {
  const extensions: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'text/plain': 'txt',
    'text/csv': 'csv',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      'docx',
  };
  const extension = extensions[mimeType];
  if (!extension) throw new Error('Unsupported attachment type');
  return extension;
}

export function attachmentMimeType(
  provided: string | undefined,
  name: string,
): string {
  const value = provided?.toLowerCase().split(';')[0]?.trim();
  if (value && ALLOWED_ATTACHMENT_TYPES.includes(value)) return value;
  const extension = name.toLowerCase().split('.').at(-1);
  const candidate = ALLOWED_ATTACHMENT_TYPES.find(
    (mimeType) =>
      attachmentExtension(mimeType) === extension ||
      (mimeType === 'image/jpeg' && extension === 'jpeg'),
  );
  if (!candidate) throw new Error('This attachment type is not supported');
  return candidate;
}

export function isSandboxCacheUri(uri: string, cacheRoot: string): boolean {
  try {
    const value = new URL(uri);
    const root = new URL(cacheRoot);
    return (
      value.protocol === 'file:' &&
      root.protocol === 'file:' &&
      value.host === root.host &&
      value.pathname.startsWith(root.pathname.replace(/\/$/, '') + '/')
    );
  } catch {
    return false;
  }
}

export function documentHtml(document: DocumentSpec): string {
  let totalCells = 0;
  const checkedText = (value: unknown): string => {
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      (typeof value === 'number' && !Number.isFinite(value)) ||
      String(value).length > 4000
    ) {
      throw new Error('Document contains an invalid or oversized value');
    }
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };
  if (
    !document ||
    !Array.isArray(document.sections) ||
    document.sections.length > 40
  )
    throw new Error('Invalid document');
  const title = checkedText(document.title);
  const labels = document.labels;
  if (
    labels &&
    (!Number.isFinite(labels.widthMm) ||
      !Number.isFinite(labels.heightMm) ||
      labels.widthMm < 30 ||
      labels.widthMm > 150 ||
      labels.heightMm < 20 ||
      labels.heightMm > 150)
  )
    throw new Error(
      'Label width must be 30–150 mm and height must be 20–150 mm',
    );
  const sections = document.sections
    .map((section: DocumentSection) => {
      if (
        !Array.isArray(section.columns) ||
        !section.columns.length ||
        section.columns.length > 12 ||
        !Array.isArray(section.rows) ||
        section.rows.length > 2000
      )
        throw new Error('Invalid document table');
      const rows = section.rows
        .map((row: readonly (string | number)[]) => {
          if (
            !Array.isArray(row) ||
            row.length !== section.columns.length ||
            (totalCells += row.length) > 10000
          ) {
            throw new Error('Document table exceeds its supported size');
          }
          if (labels) {
            const text = row.map(checkedText);
            // Reject oversized label content instead of silently clipping factory instructions.
            if (
              text.join('').length >
              Math.floor((labels.widthMm * labels.heightMm) / 3)
            )
              throw new Error(
                'Label content needs a larger label size or a smaller print batch',
              );
            return `<article class="label"><h2>${text[0]}</h2>${text
              .slice(1)
              .map(
                (value, index) =>
                  `<div><strong>${checkedText(section.columns[index + 1])}:</strong> ${value}</div>`,
              )
              .join(
                '',
              )}${document.footer ? `<footer>${checkedText(document.footer)}</footer>` : ''}</article>`;
          }
          return `<tr>${row.map((cell) => `<td>${checkedText(cell)}</td>`).join('')}</tr>`;
        })
        .join('');
      return labels
        ? rows
        : `<section><h2>${checkedText(section.heading)}</h2><table><thead><tr>${section.columns.map((column: string) => `<th>${checkedText(column)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></section>`;
    })
    .join('');
  if (labels) {
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'; frame-src 'none'; font-src 'none'"><title>${title}</title><style>@page{size:${labels.widthMm}mm ${labels.heightMm}mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:Arial,sans-serif;color:#111}.label{width:${labels.widthMm}mm;min-height:${labels.heightMm}mm;padding:1.5mm;font-size:6pt;line-height:1.15;break-after:page;break-inside:avoid;overflow-wrap:anywhere}.label:last-child{break-after:auto}h2{font-size:8pt;line-height:1.1;margin:0 0 1mm}footer{font-size:5.5pt;margin-top:.8mm}</style></head><body>${sections}</body></html>`;
    if (html.length > 2_000_000) throw new Error('Label document is too large');
    return html;
  }
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'; frame-src 'none'; font-src 'none'"><title>${title}</title><style>@page{size:A4;margin:18mm}body{font-family:Arial,sans-serif;color:#15252d;font-size:11px}h1{font-size:24px;margin:0 0 8px}h2{font-size:15px;margin:24px 0 10px}p{white-space:pre-wrap}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{padding:7px;border:1px solid #cfd8dc;text-align:left;overflow-wrap:anywhere}th{background:#edf3f4}tr{break-inside:avoid}thead{display:table-header-group}footer{margin-top:20px;color:#52636d}</style></head><body><h1>${title}</h1>${document.subtitle ? `<p>${checkedText(document.subtitle)}</p>` : ''}${sections}${document.footer ? `<footer>${checkedText(document.footer)}</footer>` : ''}</body></html>`;
  if (html.length > 2_000_000) throw new Error('Document is too large');
  return html;
}
