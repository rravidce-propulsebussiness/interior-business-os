import { createHash } from 'node:crypto';

const maxBodyBytes = 16 * 1024;
const maxIdTokenLength = 8192;

export type NativeGoogleInput = {
  idToken: string;
  nonce: string;
  audience: 'business' | 'client';
};

/** Syntax is only a configuration gate; OAuth registration must be verified
 * separately before an operator enables native sign-in with this Web client.
 */
export function nativeGoogleWebClientId(value: string | undefined) {
  const clientId = value?.trim();
  return clientId &&
    clientId.length <= 256 &&
    /^[0-9]+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(clientId)
    ? clientId
    : null;
}

type InputResult =
  | { ok: true; value: NativeGoogleInput }
  | { ok: false; status: 400 | 413 | 415 };

/** Count the actual bytes, including chunked bodies and false Content-Length.
 * JSON plus a mandatory same-origin Origin on the route prevents form-based
 * login CSRF; this endpoint does not provide cross-origin access.
 */
export async function readNativeGoogleInput(
  request: Request,
): Promise<InputResult> {
  const contentType = request.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== 'application/json') return { ok: false, status: 415 };
  if (Number(request.headers.get('content-length')) > maxBodyBytes)
    return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let body: unknown;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }
      chunks.push(chunk.value);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.concat(chunks, length),
    );
    body = JSON.parse(text);
  } catch {
    return { ok: false, status: 400 };
  } finally {
    reader.releaseLock();
  }

  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { ok: false, status: 400 };
  const input = body as Record<string, unknown>;
  if (
    typeof input.idToken !== 'string' ||
    input.idToken.length > maxIdTokenLength ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(input.idToken) ||
    typeof input.nonce !== 'string' ||
    !/^[A-Za-z0-9_-]{32,256}$/.test(input.nonce) ||
    (input.audience !== 'business' && input.audience !== 'client')
  ) {
    return { ok: false, status: 400 };
  }
  return {
    ok: true,
    value: {
      idToken: input.idToken,
      nonce: input.nonce,
      audience: input.audience,
    },
  };
}

/** Rejection checks only: decoded claims are untrusted. Supabase must still
 * verify the Google signature, issuer, audience, expiry and nonce before we
 * accept identity or set a session. The explicit nonce check also keeps this
 * route bound to its challenge if the provider's nonce setting is changed.
 */
export function matchesNativeGoogleClaims(
  input: NativeGoogleInput,
  clientId: string,
) {
  try {
    const payload = input.idToken.split('.')[1];
    if (!payload) return false;
    const claims: unknown = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    );
    if (!claims || typeof claims !== 'object' || Array.isArray(claims))
      return false;
    const { aud, nonce } = claims as Record<string, unknown>;
    return (
      aud === clientId &&
      nonce === createHash('sha256').update(input.nonce, 'utf8').digest('hex')
    );
  } catch {
    return false;
  }
}
