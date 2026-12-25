export interface AsyncKeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

type Manifest = { version: 1; generation: string; chunks: number };
const encoder = new TextEncoder();

function manifest(raw: string | null): Manifest | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Saved session is unreadable');
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('generation' in value) ||
    typeof value.generation !== 'string' ||
    !/^[a-z0-9-]{16,64}$/i.test(value.generation) ||
    !('chunks' in value) ||
    !Number.isSafeInteger(value.chunks) ||
    Number(value.chunks) < 1 ||
    Number(value.chunks) > 64
  )
    throw new Error('Saved session is unreadable');
  return value as Manifest;
}

/**
 * Store encrypted chunks before an atomic manifest. A failed write leaves the
 * prior session intact; no plaintext session ever falls back to filesystem data.
 */
export function createChunkedSessionStorage(
  store: AsyncKeyValueStore,
  generation: () => string,
): AsyncKeyValueStore {
  let tail: Promise<unknown> = Promise.resolve();
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation, operation);
    tail = result.catch(() => {});
    return result;
  }
  function key(value: string) {
    if (!/^[a-z0-9._-]{1,180}$/i.test(value))
      throw new Error('Invalid session storage key');
    return value;
  }
  function part(value: string, current: Manifest, index: number) {
    return `${value}.${current.generation}.${index}`;
  }
  async function removeParts(value: string, current: Manifest | null) {
    if (!current) return;
    await Promise.allSettled(
      Array.from({ length: current.chunks }, (_, index) =>
        store.removeItem(part(value, current, index)),
      ),
    );
  }
  return {
    getItem: (value) =>
      serial(async () => {
        key(value);
        const current = manifest(await store.getItem(value));
        if (!current) return null;
        let result = '';
        for (let index = 0; index < current.chunks; index++) {
          const chunk = await store.getItem(part(value, current, index));
          if (chunk === null) throw new Error('Saved session is incomplete');
          result += chunk;
        }
        if (encoder.encode(result).length > 64 * 1024)
          throw new Error('Saved session is too large');
        return result;
      }),
    setItem: (value, content) =>
      serial(async () => {
        key(value);
        if (encoder.encode(content).length > 64 * 1024)
          throw new Error('Session is too large to store securely');
        const chunks: string[] = [];
        let chunk = '';
        let bytes = 0;
        for (const character of content) {
          const size = encoder.encode(character).length;
          if (bytes + size > 1400) {
            chunks.push(chunk);
            chunk = '';
            bytes = 0;
          }
          chunk += character;
          bytes += size;
        }
        chunks.push(chunk);
        const previous = manifest(await store.getItem(value));
        const next: Manifest = {
          version: 1,
          generation: generation(),
          chunks: chunks.length,
        };
        manifest(JSON.stringify(next));
        if (previous?.generation === next.generation)
          throw new Error('Session generation must be new');
        try {
          for (let index = 0; index < chunks.length; index++)
            await store.setItem(part(value, next, index), chunks[index]!);
          await store.setItem(value, JSON.stringify(next));
        } catch (error) {
          // Outcome of the manifest write may be uncertain; do not delete its
          // chunks if the storage provider reports an error after committing.
          const actual = await store.getItem(value).then(
            (result) => ({ known: true as const, result }),
            () => ({ known: false as const }),
          );
          if (actual.known && actual.result !== JSON.stringify(next))
            await removeParts(value, next);
          throw error;
        }
        await removeParts(value, previous);
      }),
    removeItem: (value) =>
      serial(async () => {
        key(value);
        // Logout must still remove an unreadable manifest. Any inaccessible
        // orphan chunks remain encrypted and can no longer restore a session.
        let previous: Manifest | null = null;
        try {
          previous = manifest(await store.getItem(value));
        } catch {
          /* delete below */
        }
        await store.removeItem(value);
        await removeParts(value, previous);
      }),
  };
}
