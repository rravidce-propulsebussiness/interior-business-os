import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'expo-router';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import {
  createExpoUpdateCoordinator,
  startAutomaticUpdateChecks,
} from '../platform/updates';
import type {
  UpdateCoordinator,
  UpdateStatus,
} from '../platform/update-policy';

type UpdateContextValue = {
  status: UpdateStatus;
  check(): Promise<void>;
  activate(): Promise<void>;
  hold(kind: 'call' | 'transaction'): () => void;
};
const UpdateContext = createContext<UpdateContextValue | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const { store, isCurrentScope } = useWorkspace();
  const pathname = usePathname();
  const path = useRef(pathname);
  const owner = useRef(store);
  useLayoutEffect(() => {
    path.current = pathname;
    owner.current = store;
    return () => {
      owner.current = null;
    };
  }, [pathname, store]);
  const holds = useRef({
    call: new Set<symbol>(),
    transaction: new Set<symbol>(),
  });
  const coordinator = useRef<UpdateCoordinator | null>(null);
  const [reported, setStatus] = useState<{
    owner: ScopedWorkspaceStore;
    status: UpdateStatus;
  } | null>(null);
  const status: UpdateStatus =
    store && reported?.owner === store
      ? reported.status
      : { state: 'unconfigured' };
  useEffect(() => {
    if (!store) return;
    let active = true;
    const current = createExpoUpdateCoordinator({
      getActivity: () => ({
        activeCall: holds.current.call.size > 0,
        activeTransaction: holds.current.transaction.size > 0,
        // Conservative until individual form completion is explicitly integrated:
        // every business screen is protected even if its draft is already durable.
        dirtyForms:
          owner.current !== store ||
          !isCurrentScope(store) ||
          !['/', '/settings'].includes(path.current),
      }),
      flushLocalWrites: async () => {
        if (owner.current !== store || !isCurrentScope(store))
          throw new Error('Workspace changed');
        await store.flush();
        if (owner.current !== store || !isCurrentScope(store))
          throw new Error('Workspace changed');
      },
      onStatus: (value) => {
        if (active && owner.current === store && isCurrentScope(store))
          setStatus({ owner: store, status: value });
      },
    });
    coordinator.current = current;
    const stop = startAutomaticUpdateChecks(current);
    return () => {
      active = false;
      stop();
      current.stop();
      if (coordinator.current === current) coordinator.current = null;
    };
  }, [store, isCurrentScope]);
  return (
    <UpdateContext.Provider
      value={{
        status,
        async check() {
          await coordinator.current?.checkAndStage(true);
        },
        async activate() {
          await coordinator.current?.activateWhenSafe();
        },
        hold(kind) {
          const token = Symbol(kind);
          holds.current[kind].add(token);
          return () => {
            holds.current[kind].delete(token);
          };
        },
      }}
    >
      {children}
    </UpdateContext.Provider>
  );
}
export function useUpdates() {
  const value = useContext(UpdateContext);
  if (!value) throw new Error('Update provider is missing');
  return value;
}
