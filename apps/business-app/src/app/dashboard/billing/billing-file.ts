import { createHash } from 'node:crypto';

export function billingFileRequest(
  request: Request,
  context: { userId: string; organizationId: string },
  version: number,
) {
  const revision = request.headers.get('X-Billing-Version');
  if (revision === null) return 'website';
  if (
    request.headers.get('X-Workspace-Scope') !==
      context.userId + ':' + context.organizationId ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    String(version) !== revision
  )
    return 'denied';
  return 'phone';
}
export function billingDigest(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

// A regenerated PDF can differ byte-for-byte even for the same revision.
export function phoneBillingResponse(
  request: Request,
  bytes: Uint8Array,
  headers: Record<string, string>,
) {
  const digest = billingDigest(bytes);
  const tag = '"' + digest + '"';
  const length = bytes.length;
  const range = request.headers.get('Range');
  const resume = range !== null && request.headers.get('If-Range') === tag;
  const offset = resume ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= length)
    return new Response(null, {
      status: 416,
      headers: {
        'Content-Range': 'bytes */' + length,
        'Cache-Control': 'private, no-store',
      },
    });
  return new Response(bytes.slice(offset), {
    status: resume ? 206 : 200,
    headers: {
      ...headers,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Billing-SHA256': digest,
      'X-Billing-Length': String(length),
      'Accept-Ranges': 'bytes',
      ETag: tag,
      'Content-Length': String(length - offset),
      ...(resume
        ? {
            'Content-Range':
              'bytes ' + offset + '-' + (length - 1) + '/' + length,
          }
        : {}),
    },
  });
}
