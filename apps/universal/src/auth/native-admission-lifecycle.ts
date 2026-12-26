import type { AdmissionLifecycle } from './admission-lifecycle-types';

type NativeLifecyclePort = Readonly<{
  currentState: string | null | undefined;
  addEventListener(
    event: 'change' | 'focus' | 'blur',
    listener: () => void,
  ): { remove(): void };
}>;

/** Monitor from process initialization, including periods with no admission.
 * Android blur does not change AppState.currentState. */
export function createNativeAdmissionLifecycle(
  appState: NativeLifecyclePort,
  android: boolean,
): AdmissionLifecycle & { dispose(): void } {
  let focused = true;
  let closed = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // Every authority owner must receive the transition.
      }
    }
  };
  const subscriptions = [appState.addEventListener('change', notify)];
  if (android) {
    subscriptions.push(
      appState.addEventListener('blur', () => {
        focused = false;
        notify();
      }),
      appState.addEventListener('focus', () => {
        focused = true;
        notify();
      }),
    );
  }
  return Object.freeze({
    isForeground: () =>
      !closed && focused && appState.currentState === 'active',
    subscribe(listener: () => void) {
      if (closed) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      if (closed) return;
      closed = true;
      notify();
      listeners.clear();
      for (const subscription of subscriptions) subscription.remove();
    },
  });
}
