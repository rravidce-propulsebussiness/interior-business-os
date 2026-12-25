import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { useNetworkState } from 'expo-network';
import {
  createLeadReadV2Transport,
  createProjectGateAdmissionTransport,
} from '../auth/client';
import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport';
import { admissionLifecycle } from '../auth/admission-lifecycle';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport';
import { createDeviceServices } from '../platform/device-services';
import type { DeviceServices } from '../platform/device-types';
import { openWorkspaceStore } from './workspace-store';
import { demoScopes, seedDemoWorkspace } from './demo-workspace';
import {
  WorkspaceSession,
  emptyWorkspaceSession,
  type WorkspaceSessionSnapshot,
} from './workspace-session';
import type { FeedSyncResult } from './feed-sync';
import type {
  ScopedWorkspaceStore,
  WorkspaceDraft,
  WorkspaceRecord,
} from './workspace-types';

type Context = WorkspaceSessionSnapshot & {
  online: boolean;
  switchAccount(): Promise<void>;
  openStagingWorkspace(): Promise<void>;
  openStagingProject(projectId: string): Promise<void>;
  getProjectGateReadAdmission(
    store: ScopedWorkspaceStore,
  ): ProjectGateReadAdmission;
  returnToTestWorkspace(): Promise<void>;
  refreshStagingLeads(): Promise<FeedSyncResult>;
  getStagingReadAdmission(store: ScopedWorkspaceStore): LeadReadV2Admission;
  setStagingReadsPaused(value: boolean): void;
  noteEditingAdmitted(store: ScopedWorkspaceStore): void;
  setSyncEnabled(value: boolean): Promise<void>;
  isCurrentScope(
    store: ScopedWorkspaceStore | null,
    devices?: DeviceServices | null,
  ): boolean;
};
const WorkspaceContext = createContext<Context | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState(emptyWorkspaceSession);
  const session = useRef<WorkspaceSession | null>(null);
  const network = useNetworkState();
  const online = network.isInternetReachable ?? network.isConnected ?? false;
  const connectivity = useRef(online);
  useLayoutEffect(() => {
    connectivity.current = online;
    session.current?.setOnline(online);
  }, [online]);
  useEffect(() => {
    const owner = new WorkspaceSession({
      fixtures: demoScopes,
      open: openWorkspaceStore,
      seed: seedDemoWorkspace,
      devices: createDeviceServices,
      loadAdmission: () => createLeadReadV2Transport().load(),
      loadProjectGateAdmission: (projectId) =>
        createProjectGateAdmissionTransport().load(projectId),
      lifecycle: admissionLifecycle,
    });
    session.current = owner;
    owner.setOnline(connectivity.current);
    const stop = owner.subscribe(() => setSnapshot(owner.getSnapshot()));
    void owner.start().catch(() => undefined);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') owner.refreshView();
    });
    return () => {
      stop();
      foreground.remove();
      if (session.current === owner) session.current = null;
      void owner.dispose().catch(() => undefined);
    };
  }, []);
  const requireSession = useCallback(() => {
    if (!session.current) throw new Error('Workspace is not ready');
    return session.current;
  }, []);
  const switchAccount = useCallback(
    () => requireSession().switchAccount(),
    [requireSession],
  );
  const openStagingWorkspace = useCallback(
    () => requireSession().openStaging(),
    [requireSession],
  );
  const openStagingProject = useCallback(
    (projectId: string) => requireSession().openStagingProject(projectId),
    [requireSession],
  );
  const getProjectGateReadAdmission = useCallback(
    (store: ScopedWorkspaceStore) =>
      requireSession().getProjectGateReadAdmission(store),
    [requireSession],
  );
  const returnToTestWorkspace = useCallback(
    () => requireSession().returnToFixture(),
    [requireSession],
  );
  const refreshStagingLeads = useCallback(
    () => requireSession().refreshStagingLeads(),
    [requireSession],
  );
  const setStagingReadsPaused = useCallback(
    (value: boolean) => requireSession().setStagingReadsPaused(value),
    [requireSession],
  );
  const noteEditingAdmitted = useCallback(
    (store: ScopedWorkspaceStore) =>
      requireSession().noteEditingAdmitted(store),
    [requireSession],
  );
  const getStagingReadAdmission = useCallback(
    (store: ScopedWorkspaceStore) =>
      requireSession().getStagingReadAdmission(store),
    [requireSession],
  );
  const setSyncEnabled = useCallback(
    (value: boolean) => requireSession().setSyncEnabled(value),
    [requireSession],
  );
  const isCurrentScope = useCallback(
    (store: ScopedWorkspaceStore | null, devices?: DeviceServices | null) =>
      session.current?.isCurrentScope(store, devices) ?? false,
    [],
  );
  return (
    <WorkspaceContext.Provider
      value={{
        ...snapshot,
        online,
        switchAccount,
        openStagingWorkspace,
        openStagingProject,
        getProjectGateReadAdmission,
        returnToTestWorkspace,
        refreshStagingLeads,
        getStagingReadAdmission,
        setStagingReadsPaused,
        noteEditingAdmitted,
        setSyncEnabled,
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
        query.store.can('record:read', query.module)
          ? query.store.list(query.module, {
              search: query.search,
              offset: query.offset,
              limit: 25,
            })
          : Promise.resolve([]),
        query.store.can('draft:read', query.module)
          ? query.store.listDrafts(query.module, {
              search: query.search,
              offset: query.offset,
              limit: 25,
            })
          : Promise.resolve([]),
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
