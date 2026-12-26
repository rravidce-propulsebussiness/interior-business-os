export type ResourceSnapshot<T> =
  | Readonly<{ state: 'idle' | 'loading'; value: null }>
  | Readonly<{ state: 'ready'; value: T }>
  | Readonly<{ state: 'error'; value: null }>;

// Keep the resource above route lifetimes, not inside a mounted screen.
export function createLocalResource<T>(load: () => Promise<T>) {
  let snapshot: ResourceSnapshot<T> = { state: 'idle', value: null };
  let pending: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  function publish(next: ResourceSnapshot<T>) {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ensure(): Promise<void> {
      if (pending) return pending;
      if (snapshot.state === 'ready') return Promise.resolve();
      const task = Promise.resolve()
        .then(load)
        .then(
          (value) => {
            publish({ state: 'ready', value });
          },
          () => {
            publish({ state: 'error', value: null });
          },
        )
        .finally(() => {
          pending = null;
        });
      pending = task;
      publish({ state: 'loading', value: null });
      return task;
    },
  };
}

// One queue around all public database operations. A transaction may use the
// underlying connection directly; callers must not enqueue from inside it.
export function createSerialExecutor() {
  let tail: Promise<void> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(work);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
