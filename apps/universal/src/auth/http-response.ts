import { AuthClientError } from './errors';

function invalid(): never {
  throw new AuthClientError('INVALID_RESPONSE');
}

export function parseUntrustedJson(text: string): unknown {
  try {
    return JSON.parse(text, (key, value: unknown) => {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor')
        return invalid();
      return value;
    });
  } catch {
    return invalid();
  }
}

/** Settle a retired or timed-out request even if a native adapter ignores abort. */
export function untilAborted<T>(
  task: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', aborted);
      complete();
    };
    const aborted = () =>
      finish(() => reject(new AuthClientError('NETWORK_UNAVAILABLE')));
    signal.addEventListener('abort', aborted, { once: true });
    task.then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
    if (signal.aborted) aborted();
  });
}

export async function boundedJsonResponse(
  response: Response,
  options: Readonly<{ maxBytes: number; signal: AbortSignal }>,
): Promise<unknown> {
  const { maxBytes, signal } = options;
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    typeof TextEncoder !== 'function' ||
    typeof TextDecoder !== 'function' ||
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get('content-type') ?? '',
    )
  )
    return invalid();
  const declared = response.headers.get('content-length');
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > maxBytes)
  )
    return invalid();
  let text = '';
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const cancel = () => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener('abort', cancel, { once: true });
    let size = 0;
    try {
      while (true) {
        const chunk = await untilAborted(reader.read(), signal);
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxBytes) {
          cancel();
          return invalid();
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      signal.removeEventListener('abort', cancel);
      try {
        reader.releaseLock();
      } catch {
        /* a cancelled native read may still be settling */
      }
    }
  } else {
    // Some native fetch implementations expose only text(); reject before JSON parsing.
    text = await untilAborted(response.text(), signal);
    if (
      text.length > maxBytes ||
      new TextEncoder().encode(text).byteLength > maxBytes
    )
      return invalid();
  }
  if (signal.aborted) throw new AuthClientError('NETWORK_UNAVAILABLE');
  return parseUntrustedJson(text);
}
