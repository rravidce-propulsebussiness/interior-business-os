// Full threads stay in memory. Android separately stores a limited encrypted inbox preview.
export function createRecentCache<T>(capacity: number) {
  const items = new Map<string, { value: T; until: number }>();
  return {
    read(key: string) {
      const entry = items.get(key);
      if (!entry || entry.until <= Date.now()) {
        items.delete(key);
        return undefined;
      }
      return entry.value;
    },
    save(key: string, value: T) {
      items.delete(key);
      items.set(key, { value, until: Date.now() + 5 * 60_000 });
      if (items.size > capacity) {
        const first = items.keys().next().value;
        if (first !== undefined) items.delete(first);
      }
    },
  };
}
