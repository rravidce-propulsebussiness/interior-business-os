import type { UpdateCoordinator } from './update-policy.ts';

export type UpdatePoller = Pick<
  UpdateCoordinator,
  'checkAndStage' | 'activateWhenSafe' | 'getConfiguration' | 'stop'
>;
export type PollEnvironment = Readonly<{
  isForeground: () => boolean;
  isConnected: () => Promise<boolean>;
  subscribeForeground: (callback: () => void) => () => void;
  schedule: (callback: () => void, intervalMs: number) => () => void;
}>;

// A foreground-only poll. The coordinator owns network-check throttling and
// the final write/activity gates. No update request is made while disabled.
export function startUpdatePolling(
  coordinator: UpdatePoller,
  env: PollEnvironment,
): () => void {
  let disposed = false;
  let pending = false;
  const poll = async () => {
    if (
      disposed ||
      pending ||
      !env.isForeground() ||
      !coordinator.getConfiguration().enabled
    )
      return;
    pending = true;
    try {
      if (!(await env.isConnected()) || disposed || !env.isForeground())
        return;
      await coordinator.checkAndStage();
      if (!disposed && env.isForeground())
        await coordinator.activateWhenSafe();
    } catch {
      // Polling is opportunistic; a network or OS failure must not interrupt work.
    } finally {
      pending = false;
    }
  };
  const tick = () => {
    void poll();
  };
  const unsubscribe = env.subscribeForeground(tick);
  const cancelTimer = env.schedule(tick, 60_000);
  tick();
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    cancelTimer();
    coordinator.stop();
  };
}
