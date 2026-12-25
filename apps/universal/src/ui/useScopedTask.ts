import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWorkspace } from '../data/WorkspaceProvider';

/** Fence asynchronous device/UI work to the committed view and its scope/document. */
export function useScopedTask(identity = '') {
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
      !devices ||
      committed.current !== target ||
      !isCurrentScope(store, devices) ||
      pending.current?.target === target
    )
      return null;
    const token = { target };
    pending.current = token;
    setFeedback({ target, busy: true, message: '' });
    const ownsView = () =>
      committed.current === target && pending.current === token;
    const isCurrent = () => ownsView() && isCurrentScope(store, devices);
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
    available: !!store && !!devices && !switching,
    busy: visible && feedback.busy,
    message: visible ? feedback.message : '',
  };
}
