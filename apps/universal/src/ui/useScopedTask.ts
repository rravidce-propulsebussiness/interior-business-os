import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../data/WorkspaceProvider';

/** Fence asynchronous device/UI work to the committed view and its scope/document. */
function useWorkspaceTask(identity: string, requiresDevices: boolean) {
  const { store, devices, switching, isCurrentScope } = useWorkspace();
  const target = useMemo(
    () => ({ store, devices, identity }),
    [store, devices, identity],
  );
  type Target = typeof target;
  type Token = { target: Target };
  const committed = useRef<Target | null>(null);
  const pending = useRef<Token | null>(null);
  const [feedback, setFeedback] = useState<{
    target: Target;
    busy: boolean;
    message: string;
  } | null>(null);

  useLayoutEffect(() => {
    committed.current = target;
    return () => {
      if (committed.current === target) committed.current = null;
      if (pending.current?.target === target) pending.current = null;
    };
  }, [target]);

  function begin() {
    if (
      !store ||
      (requiresDevices && !devices) ||
      committed.current !== target ||
      !isCurrentScope(store, requiresDevices ? devices : undefined) ||
      pending.current?.target === target
    )
      return null;
    const token = { target };
    pending.current = token;
    setFeedback({ target, busy: true, message: '' });
    const ownsView = () =>
      committed.current === target && pending.current === token;
    const isCurrent = () =>
      ownsView() &&
      isCurrentScope(store, requiresDevices ? devices : undefined);
    return {
      store,
      devices,
      isCurrent,
      assertCurrent() {
        if (!isCurrent())
          throw new Error('The active workspace or document changed');
      },
      finish(message = '') {
        const view = ownsView();
        const active = isCurrent();
        if (pending.current === token) pending.current = null;
        if (view)
          setFeedback({ target, busy: false, message: active ? message : '' });
      },
    };
  }

  const visible = feedback?.target === target && !switching;
  return {
    begin,
    available:
      !!store &&
      (!requiresDevices || !!devices) &&
      !switching &&
      isCurrentScope(store, requiresDevices ? devices : undefined),
    busy: visible && feedback.busy,
    message: visible ? feedback.message : '',
  };
}

export function useScopedTask(identity = '') {
  const task = useWorkspaceTask(identity, true);
  return {
    ...task,
    begin() {
      const operation = task.begin();
      if (!operation?.devices) return null;
      return { ...operation, devices: operation.devices };
    },
  };
}

/** Record-scoped operations never receive general device-service capabilities. */
export function useScopedRecordTask(identity: string) {
  const task = useWorkspaceTask(identity, false);
  return {
    ...task,
    begin() {
      const operation = task.begin();
      if (!operation) return null;
      const { store, isCurrent, assertCurrent, finish } = operation;
      return { store, isCurrent, assertCurrent, finish };
    },
  };
}
