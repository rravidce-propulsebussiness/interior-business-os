import type { AdmissionLifecycle } from './admission-lifecycle-types';

type EventPort = Readonly<{
  addEventListener(event: string, listener: () => void): void;
  removeEventListener(event: string, listener: () => void): void;
}>;
type DocumentPort = EventPort &
  Readonly<{
    visibilityState: string;
    hasFocus(): boolean;
  }>;

export function createBrowserAdmissionLifecycle(
  document: DocumentPort,
  window: EventPort,
): AdmissionLifecycle & { dispose(): void } {
  let focused = document.hasFocus();
  let frozen = false;
  let hidden = false;
  let closed = false;
  const listeners = new Set<() => void>();
  const registrations: {
    port: EventPort;
    event: string;
    callback: () => void;
  }[] = [];
  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* notify every authority owner */
      }
    }
  };
  const on = (
    port: EventPort,
    event: string,
    update: () => void = () => {},
  ) => {
    const callback = () => {
      update();
      notify();
    };
    port.addEventListener(event, callback);
    registrations.push({ port, event, callback });
  };
  on(document, 'visibilitychange');
  on(document, 'freeze', () => {
    frozen = true;
  });
  on(document, 'resume', () => {
    frozen = false;
  });
  on(window, 'pagehide', () => {
    hidden = true;
  });
  on(window, 'pageshow', () => {
    hidden = false;
  });
  on(window, 'blur', () => {
    focused = false;
  });
  on(window, 'focus', () => {
    focused = true;
  });
  return Object.freeze({
    isForeground: () =>
      !closed &&
      !frozen &&
      !hidden &&
      focused &&
      document.visibilityState === 'visible' &&
      document.hasFocus(),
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
      for (const { port, event, callback } of registrations)
        port.removeEventListener(event, callback);
    },
  });
}
