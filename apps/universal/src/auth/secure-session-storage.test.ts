import { describe, expect, it } from 'vitest';
import {
  createChunkedSessionStorage,
  type AsyncKeyValueStore,
} from './secure-session-storage';

function fixture() {
  const data = new Map<string, string>();
  let generation = 0;
  const raw: AsyncKeyValueStore = {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  return {
    data,
    raw,
    storage: createChunkedSessionStorage(
      raw,
      () => 'generation-' + String(++generation).padStart(8, '0'),
    ),
  };
}

describe('encrypted provider session chunking', () => {
  it('keeps Unicode chunks below the secure provider limit and removes old generations', async () => {
    const { data, storage } = fixture();
    const value = '🔐'.repeat(900) + 'account';
    await storage.setItem('session', value);
    expect(await storage.getItem('session')).toBe(value);
    for (const [key, chunk] of data)
      if (key !== 'session')
        expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(
          1400,
        );
    await storage.setItem('session', 'next');
    expect(await storage.getItem('session')).toBe('next');
    expect(data.size).toBe(2);
    await storage.removeItem('session');
    expect(data.size).toBe(0);
  });
  it('preserves the prior session when a new chunk write fails', async () => {
    const { raw, storage } = fixture();
    await storage.setItem('session', 'previous');
    const write = raw.setItem;
    raw.setItem = async (key, value) => {
      if (key.endsWith('.1')) throw new Error('provider failure');
      await write(key, value);
    };
    await expect(
      storage.setItem('session', 'x'.repeat(4000)),
    ).rejects.toThrow();
    expect(await storage.getItem('session')).toBe('previous');
  });
  it('does not destroy a committed session if manifest acknowledgement and readback both fail', async () => {
    const { raw, storage } = fixture();
    const write = raw.setItem;
    const read = raw.getItem;
    raw.setItem = async (key, value) => {
      await write(key, value);
      if (key === 'session') throw new Error('uncertain acknowledgement');
    };
    let manifestReads = 0;
    raw.getItem = async (key) => {
      if (key === 'session' && ++manifestReads > 1)
        throw new Error('temporarily locked');
      return read(key);
    };
    await expect(storage.setItem('session', 'committed')).rejects.toThrow();
    raw.getItem = read;
    expect(await storage.getItem('session')).toBe('committed');
  });
  it('fails closed on missing chunks, and logout still removes a corrupt manifest', async () => {
    const { data, storage } = fixture();
    await storage.setItem('session', 'value');
    for (const key of data.keys()) if (key !== 'session') data.delete(key);
    await expect(storage.getItem('session')).rejects.toThrow('incomplete');
    data.set('session', 'malformed');
    await storage.removeItem('session');
    expect(await storage.getItem('session')).toBeNull();
  });
});
