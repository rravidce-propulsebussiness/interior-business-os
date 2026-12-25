import { createHash } from 'node:crypto';

// Only resume against exactly the same authenticated object. An obsolete
// validator returns a full response, so unrelated versions are never spliced.
export async function attachmentResponse(
  request: Request,
  file: Blob,
  stored: boolean,
  headers: Record<string, string>,
) {
  if (!file.size || file.size > 16 * 1024 * 1024)
    return new Response(null, { status: 413, headers });
  const digest = createHash('sha256')
    .update(new Uint8Array(await file.arrayBuffer()))
    .digest('hex');
  const etag = '"' + digest + '"';
  const range = request.headers.get('range');
  const resume = range !== null && request.headers.get('if-range') === etag;
  const offset = resume ? Number(/^bytes=(\d{1,8})-$/.exec(range)?.[1]) : 0;
  if (!Number.isSafeInteger(offset) || offset >= file.size)
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': 'bytes */' + file.size },
    });
  return new Response(offset ? file.slice(offset) : file, {
    status: offset ? 206 : 200,
    headers: {
      ...headers,
      'Content-Type': file.type || 'application/octet-stream',
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'X-Cloud-Copy': stored ? 'yes' : 'no',
      'X-Content-SHA256': digest,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(file.size - offset),
      ETag: etag,
      ...(offset
        ? {
            'Content-Range':
              'bytes ' + offset + '-' + (file.size - 1) + '/' + file.size,
          }
        : {}),
    },
  });
}
