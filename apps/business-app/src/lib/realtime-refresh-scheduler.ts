/** Lifecycle-independent scheduling so disconnected polling and burst
 * coalescing can be tested without starting a real WebSocket. */
export function createRealtimeRefreshScheduler({
  refresh,
  visible,
  fallbackMs,
  debounceMs,
  refreshWhenHidden,
}: {
  refresh: () => void;
  visible: () => boolean;
  fallbackMs: number;
  debounceMs: number;
  refreshWhenHidden: boolean;
}) {
  let active = true;
  let healthy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (!active || (!refreshWhenHidden && !visible()) || timer !== undefined)
      return;
    timer = setTimeout(() => {
      timer = undefined;
      if (active) refresh();
    }, debounceMs);
  };
  const fallback = setInterval(() => {
    if (!healthy && visible()) schedule();
  }, fallbackMs);
  return {
    schedule,
    status(status: string) {
      if (!active) return;
      const old = healthy;
      healthy = status === 'SUBSCRIBED';
      if ((healthy && !old) || (!healthy && old && visible())) schedule();
    },
    resume() {
      if (visible()) schedule();
    },
    stop() {
      active = false;
      clearInterval(fallback);
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
