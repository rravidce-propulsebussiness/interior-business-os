import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWorkspace } from './WorkspaceProvider';
import type { WorkspaceData } from './workspace-types';

export function useDraft(module: string, id: string, defaults: WorkspaceData) {
  const { store, switching, isCurrentScope } = useWorkspace();
  // Callers commonly create the JSON template inline; equivalent templates keep one identity.
  const templateJson = JSON.stringify(defaults);
  const template = useMemo(
    () => JSON.parse(templateJson) as WorkspaceData,
    [templateJson],
  );
  const identity = useMemo(
    () => ({ store, module, id, template }),
    [store, module, id, template],
  );
  type Identity = typeof identity;
  type Status = 'loading' | 'saved' | 'saving' | 'error';
  const [snapshot, setSnapshot] = useState<{
    identity: Identity;
    data: WorkspaceData;
    ready: boolean;
    status: Status;
  } | null>(null);
  const committed = useRef<Identity | null>(null);
  const working = useRef<{
    identity: Identity;
    data: WorkspaceData;
    ready: boolean;
    attempt: number;
  } | null>(null);

  useLayoutEffect(() => {
    committed.current = identity;
    working.current = {
      identity,
      data: identity.template,
      ready: false,
      attempt: 0,
    };
    return () => {
      if (committed.current === identity) committed.current = null;
    };
  }, [identity]);

  useEffect(() => {
    let active = true;
    if (identity.store) {
      void Promise.all([
        identity.store.getDraft(identity.module, identity.id),
        identity.store.get(identity.module, identity.id),
      ])
        .then(([draft, record]) => {
          if (!active || committed.current !== identity) return;
          const initial = {
            ...identity.template,
            ...(draft?.data ?? record?.data ?? {}),
          };
          working.current = {
            identity,
            data: initial,
            ready: true,
            attempt: 0,
          };
          setSnapshot({
            identity,
            data: initial,
            ready: true,
            status: 'saved',
          });
        })
        .catch(() => {
          if (active && committed.current === identity) {
            setSnapshot({
              identity,
              data: identity.template,
              ready: false,
              status: 'error',
            });
          }
        });
    }
    return () => {
      active = false;
    };
  }, [identity]);

  const update = useCallback(
    (patch: WorkspaceData) => {
      const current = working.current;
      if (
        !identity.store ||
        committed.current !== identity ||
        current?.identity !== identity ||
        !current.ready ||
        !isCurrentScope(identity.store)
      )
        return;
      const next = { ...current.data, ...patch };
      const attempt = current.attempt + 1;
      working.current = { identity, data: next, ready: true, attempt };
      setSnapshot({ identity, data: next, ready: true, status: 'saving' });
      const complete = (status: Status) => {
        if (
          committed.current === identity &&
          working.current?.identity === identity &&
          working.current.attempt === attempt
        ) {
          setSnapshot({ identity, data: next, ready: true, status });
        }
      };
      try {
        void identity.store.saveDraft(identity.module, identity.id, next).then(
          () => complete('saved'),
          () => complete('error'),
        );
      } catch {
        complete('error');
      }
    },
    [identity, isCurrentScope],
  );

  const visible = store !== null && snapshot?.identity === identity;
  return {
    data: visible ? snapshot.data : template,
    update,
    ready: visible && snapshot.ready && !switching,
    status: visible ? snapshot.status : ('loading' as const),
  };
}
