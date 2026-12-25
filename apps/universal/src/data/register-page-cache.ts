// Presentation-only cache. The local database remains authoritative. A page is
// reusable only in the exact workspace owner and durable generation that read
// it. Callers must also check the current scope before exposing cached rows.
// Keep a bounded number of pages, with no persisted or shared account state.
export function createRegisterPageCache<T>(capacity = 8) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 32)
    throw Error('Invalid register cache capacity');
  const owners = new WeakMap<
    object,
    { generation: number; pages: Map<string, T> }
  >();
  return {
    peek(owner: object, generation: number, key: string): T | undefined {
      const cached = owners.get(owner);
      return cached?.generation === generation
        ? cached.pages.get(key)
        : undefined;
    },
    remember(owner: object, generation: number, key: string, page: T): void {
      let cached = owners.get(owner);
      if (cached && cached.generation > generation) return;
      if (!cached || cached.generation !== generation) {
        cached = { generation, pages: new Map() };
        owners.set(owner, cached);
      }
      cached.pages.delete(key);
      cached.pages.set(key, page);
      if (cached.pages.size > capacity)
        cached.pages.delete(cached.pages.keys().next().value!);
    },
    forget(owner: object, generation: number, key: string): void {
      const cached = owners.get(owner);
      if (cached?.generation === generation) cached.pages.delete(key);
    },
  };
}
