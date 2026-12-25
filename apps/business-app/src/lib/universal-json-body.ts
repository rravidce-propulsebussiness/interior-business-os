import 'server-only';

export class UniversalBodyError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export async function readUniversalJsonBody(
  request: Request,
  maximumBytes: number,
): Promise<unknown> {
  const mime = request.headers.get('content-type')?.split(';')[0]?.trim();
  if (mime?.toLowerCase() !== 'application/json')
    throw new UniversalBodyError(415, 'UNSUPPORTED_MEDIA_TYPE');
  const encoding = request.headers
    .get('content-encoding')
    ?.trim()
    .toLowerCase();
  if (encoding && encoding !== 'identity')
    throw new UniversalBodyError(415, 'UNSUPPORTED_CONTENT_ENCODING');
  const length = request.headers.get('content-length');
  let declared: number | null = null;
  if (length !== null) {
    if (!/^\d+$/.test(length))
      throw new UniversalBodyError(400, 'VALIDATION_FAILED');
    declared = Number(length);
    if (!Number.isSafeInteger(declared) || declared > maximumBytes)
      throw new UniversalBodyError(413, 'PAYLOAD_TOO_LARGE');
  }
  if (!request.body) throw new UniversalBodyError(400, 'VALIDATION_FAILED');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      if (request.signal.aborted)
        throw new UniversalBodyError(400, 'VALIDATION_FAILED');
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes)
        throw new UniversalBodyError(413, 'PAYLOAD_TOO_LARGE');
      chunks.push(value);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // A disconnected request may already have closed its stream.
    }
    if (error instanceof UniversalBodyError) throw error;
    throw new UniversalBodyError(400, 'VALIDATION_FAILED');
  } finally {
    reader.releaseLock();
  }
  if (declared !== null && declared !== size)
    throw new UniversalBodyError(400, 'VALIDATION_FAILED');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new UniversalBodyError(400, 'VALIDATION_FAILED');
  }
}
