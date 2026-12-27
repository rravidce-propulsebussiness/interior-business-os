import { networkAvailable } from './network-availability';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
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
import { fixturePreference } from '../platform/fixture-preference';
import { startTemporaryExportMaintenance } from '../platform/temporary-export-maintenance';
import type { DeviceServices } from '../platform/device-types';
import { openWorkspaceStore } from './workspace-store';
import { demoScopes, seedDemoWorkspace } from './demo-workspace';
import {
  WorkspaceSession,
  emptyWorkspaceSession,
  type WorkspaceSessionSnapshot,
} from './workspace-session';
import type { FeedSyncResult } from './feed-sync';
import type { ScopedWorkspaceStore } from './workspace-types';
import { useWorkspaceRows } from './use-workspace-rows';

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
  setAutoSendEnabled(store: ScopedWorkspaceStore, value: boolean): void;
  isCurrentScope(
    store: ScopedWorkspaceStore | null,
    devices?: DeviceServices | null,
    generation?: number,
  ): boolean;
};
const WorkspaceContext = createContext<Context | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState(emptyWorkspaceSession);
  const session = useRef<WorkspaceSession | null>(null);
  const network = useNetworkState();
  const online = networkAvailable(network);
  const connectivity = useRef(online);
  useLayoutEffect(() => {
    connectivity.current = online;
    session.current?.setOnline(online);
  }, [online]);
  useEffect(() => {
    const maintenance = startTemporaryExportMaintenance();
    const owner = new WorkspaceSession({
      fixtures: demoScopes,
      fixturePreference,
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
      if (state === 'active') {
        maintenance.refresh();
        owner.refreshView();
      }
    });
    return () => {
      stop();
      foreground.remove();
      maintenance.close();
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
  const setAutoSendEnabled = useCallback(
    (store: ScopedWorkspaceStore, value: boolean) =>
      requireSession().setAutoSendEnabled(store, value),
    [requireSession],
  );
  const isCurrentScope = useCallback(
    (
      store: ScopedWorkspaceStore | null,
      devices?: DeviceServices | null,
      generation?: number,
    ) => session.current?.isCurrentScope(store, devices, generation) ?? false,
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
        setAutoSendEnabled,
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
  return useWorkspaceRows(useWorkspace(), module, search, offset);
}
