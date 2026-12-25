import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { useNetworkState } from 'expo-network';
import { createDeviceServices } from '../platform/device-services';
import type { DeviceServices } from '../platform/device-types';
import { openWorkspaceStore } from './workspace-store';
import { demoScopes, seedDemoWorkspace } from './demo-workspace';
import type {
  ScopedWorkspaceStore,
  WorkspaceDraft,
  WorkspaceRecord,
} from './workspace-types';

type Context = {
  store: ScopedWorkspaceStore | null;
  error: string | null;
  account: number;
  switchAccount(): Promise<void>;
  online: boolean;
  syncEnabled: boolean;
  setSyncEnabled(value: boolean): Promise<void>;
  generation: number;
  devices: DeviceServices | null;
  switching: boolean;
  isCurrentScope(
    store: ScopedWorkspaceStore | null,
    devices?: DeviceServices | null,
  ): boolean;
};
const WorkspaceContext = createContext<Context | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<ScopedWorkspaceStore | null>(null);
  const [devices, setDevices] = useState<DeviceServices | null>(null);
  const currentDevices = useRef<DeviceServices | null>(null);
  const current = useRef<ScopedWorkspaceStore | null>(null);
  const [account, setAccount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const network = useNetworkState();
  const online = network.isInternetReachable ?? network.isConnected ?? false;
  const [syncEnabled, setSync] = useState(false);
  const [generation, setGeneration] = useState(0);
  const switching = useRef(false);
  const [isSwitching, setSwitching] = useState(false);
  const isCurrentScope = useCallback(
    (
      candidate: ScopedWorkspaceStore | null,
      candidateDevices?: DeviceServices | null,
    ) =>
      !switching.current &&
      candidate !== null &&
      current.current === candidate &&
      (candidateDevices === undefined ||
        currentDevices.current === candidateDevices),
    [],
  );
  useEffect(() => {
    let active = true;
    let opened: ScopedWorkspaceStore | null = null;
    let openedDevices: DeviceServices | null = null;
    let unsubscribe = () => {};
    void openWorkspaceStore({
      scope: demoScopes[account]!,
      access: { kind: 'fixture' },
    })
      .then(async (value) => {
        opened = value;
        if (!active) {
          await value.close();
          return;
        }
        await seedDemoWorkspace(value);
        const settings = await value.getSettings();
        if (!active) {
          await value.close();
          return;
        }
        unsubscribe = value.subscribe(() => {
          if (!value.isActive()) {
            if (current.current === value) {
              current.current = null;
              currentDevices.current = null;
              setStore(null);
              setDevices(null);
              void openedDevices?.close().catch(() => undefined);
            }
          }
          setGeneration((g) => g + 1);
        });
        openedDevices = createDeviceServices({
          scope: value.scope,
          access: { kind: 'fixture' },
        });
        currentDevices.current = openedDevices;
        current.current = value;
        setSync(settings.syncEnabled);
        setStore(value);
        setDevices(openedDevices);
      })
      .catch(() => {
        if (active)
          setError(
            'Protected local storage could not be opened. Your saved data has not been replaced.',
          );
      });
    return () => {
      active = false;
      unsubscribe();
      if (current.current === opened) current.current = null;
      if (currentDevices.current === openedDevices)
        currentDevices.current = null;
      void openedDevices?.close();
      void opened?.close();
    };
  }, [account]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setGeneration((g) => g + 1);
    });
    return () => subscription.remove();
  }, []);
  const switchAccount = useCallback(async () => {
    if (switching.current) return;
    switching.current = true;
    setSwitching(true);
    setError(null);
    const old = current.current;
    const oldDevices = currentDevices.current;
    let retiring = false;
    try {
      await old?.flush();
      retiring = true;
      await oldDevices?.close();
      await old?.close();
      current.current = null;
      currentDevices.current = null;
      setStore(null);
      setDevices(null);
      setAccount((value) => (value + 1) % demoScopes.length);
      setGeneration((g) => g + 1);
    } catch {
      if (!retiring) {
        // Preserve the mounted form and its in-memory value when persistence fails.
        setError(
          'Some changes could not be saved. This workspace is still open; retry saving before switching.',
        );
      } else {
        current.current = null;
        currentDevices.current = null;
        setStore(null);
        setDevices(null);
        void old?.close().catch(() => undefined);
        setError(
          'The saved workspace could not close safely. Please restart the application.',
        );
      }
      throw new Error('Workspace switch did not complete');
    } finally {
      switching.current = false;
      setSwitching(false);
    }
  }, []);
  const setSyncEnabled = useCallback(async (value: boolean) => {
    const owner = current.current;
    if (!owner || switching.current) throw new Error('Workspace is not ready');
    await owner.setSyncEnabled(value);
    if (current.current === owner) setSync(value);
  }, []);
  return (
    <WorkspaceContext.Provider
      value={{
        store,
        error,
        account,
        switchAccount,
        online,
        syncEnabled,
        setSyncEnabled,
        generation,
        devices,
        switching: isSwitching,
        isCurrentScope,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}
export function useWorkspace(): Context {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Workspace provider is missing');
  return value;
}
export function useLocalRows(module: string, search = '', offset = 0) {
  const { store, generation } = useWorkspace();
  const query = useMemo(
    () => ({ store, module, search, offset }),
    [store, module, search, offset],
  );
  const [snapshot, setSnapshot] = useState<{
    query: typeof query;
    records: WorkspaceRecord[];
    drafts: WorkspaceDraft[];
    error: string | null;
  } | null>(null);
  useEffect(() => {
    let active = true;
    if (query.store) {
      void Promise.all([
        query.store.list(query.module, {
          search: query.search,
          offset: query.offset,
          limit: 25,
        }),
        query.store.listDrafts(query.module, {
          search: query.search,
          offset: query.offset,
          limit: 25,
        }),
      ])
        .then(([records, drafts]) => {
          if (active) setSnapshot({ query, records, drafts, error: null });
        })
        .catch(() => {
          if (active)
            setSnapshot({
              query,
              records: [],
              drafts: [],
              error: 'Local records could not be read.',
            });
        });
    }
    return () => {
      active = false;
    };
  }, [query, generation]);
  const visible = store !== null && snapshot?.query === query;
  return {
    records: visible ? snapshot.records : [],
    drafts: visible ? snapshot.drafts : [],
    error: visible ? snapshot.error : null,
    loading: !visible,
  };
}
