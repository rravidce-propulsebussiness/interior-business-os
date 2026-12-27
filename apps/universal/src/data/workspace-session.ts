import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport.ts';
import type { AdmissionLifecycle } from '../auth/admission-lifecycle-types.ts';
import type {
  LeadReadV2Admission,
  LeadReadV2Synchronizer,
} from '../auth/lead-read-v2-transport.ts';
import type { DeviceServices } from '../platform/device-types.ts';
import type { FeedSyncResult } from './feed-sync.ts';
import type { Scope } from './outbox.ts';
import { foregroundSubmissions } from './foreground-submissions.ts';
import { WorkspaceInitializationError } from './workspace-encryption-key.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
} from './workspace-types.ts';

type StagingAdmission = LeadReadV2Admission | ProjectGateReadAdmission;
function projectAdmission(
  admission: StagingAdmission,
): admission is ProjectGateReadAdmission {
  return 'kind' in admission && admission.kind === 'project-gate';
}

export type WorkspaceAdmissionInfo = Readonly<{
  recordCount: number;
  observedAt: string;
  expiresAt: string;
  projectId?: string;
}>;
export type WorkspaceReadSync = Readonly<{
  paused: boolean;
  refreshing: boolean;
  lastResult: FeedSyncResult | null;
}>;
export type WorkspaceSessionSnapshot = Readonly<{
  store: ScopedWorkspaceStore | null;
  devices: DeviceServices | null;
  kind: 'fixture' | 'staging';
  account: number;
  admission: WorkspaceAdmissionInfo | null;
  error: string | null;
  switching: boolean;
  syncEnabled: boolean;
  autoSendEnabled: boolean;
  readSync: WorkspaceReadSync | null;
  generation: number;
}>;
type Dependencies = Readonly<{
  fixtures: readonly Scope[];
  fixturePreference?: Readonly<{
    read(): Promise<number>;
    write(account: number): Promise<void>;
  }>;
  open(options: WorkspaceOptions): Promise<ScopedWorkspaceStore>;
  seed(store: ScopedWorkspaceStore): Promise<void>;
  devices(options: WorkspaceOptions): DeviceServices;
  loadAdmission(): Promise<LeadReadV2Admission>;
  loadProjectGateAdmission?(
    projectId: string,
  ): Promise<ProjectGateReadAdmission>;
  lifecycle: AdmissionLifecycle;
  /** Testable timer boundary only. It grants no authority and owns no data. */
  schedule?(callback: () => void, delayMs: number): () => void;
}>;
type Owner = {
  store: ScopedWorkspaceStore;
  devices: DeviceServices | null;
  admission: StagingAdmission | null;
  synchronizer: LeadReadV2Synchronizer | null;
  refreshing: boolean;
  manualRefresh: boolean;
  pendingRead: Promise<FeedSyncResult> | null;
  lastReadResult: FeedSyncResult | null;
  readOnlyProjection: boolean;
  everAdmittedEditing: boolean;
  retired: boolean;
  stopStore: () => void;
  stopAdmission: () => void;
  release: Promise<void> | null;
};

// A failed cached-read write is disposable only for the exact immutable V2
// projection constructed by the reviewed read admission. This predicate cannot
// be recomputed after an edit grant expires: the owner also carries a sticky
// everAdmittedEditing fence for later command/editor integration.
function readOnlyLeadProjection(admission: StagingAdmission | null): boolean {
  try {
    if (admission && projectAdmission(admission)) return false;
    const access = admission?.options.access;
    if (!access || access.kind !== 'verified') return false;
    const authority = access.getAuthority();
    const capability = authority?.capabilities[0];
    if (!authority || !capability) return false;
    return (
      Object.isFrozen(authority) &&
      Object.isFrozen(authority.capabilities) &&
      Object.isFrozen(capability) &&
      Object.isFrozen(capability.actions) &&
      Object.isFrozen(capability.scope) &&
      authority.capabilities.length === 1 &&
      capability.module === 'leads' &&
      capability.domain === 'lead' &&
      capability.projection === 'lead-root-v1' &&
      Object.keys(capability).length === 5 &&
      capability.scope.kind === 'organization' &&
      Object.keys(capability.scope).length === 1 &&
      capability.actions.length === 3 &&
      ['record:read', 'projection:replace', 'projection:delta'].every(
        (action) => capability.actions.includes(action as never),
      )
    );
  } catch {
    return false;
  }
}

export const emptyWorkspaceSession: WorkspaceSessionSnapshot = Object.freeze({
  store: null,
  devices: null,
  kind: 'fixture',
  account: 0,
  admission: null,
  error: null,
  switching: false,
  syncEnabled: false,
  autoSendEnabled: false,
  readSync: null,
  generation: 0,
});

/** Owns one existing workspace connection. It does not store records, issue
 * authority, replay commands or create a second synchronization engine. */
export class WorkspaceSession {
  private state = emptyWorkspaceSession;
  private owner: Owner | null = null;
  private closed = false;
  private sequence = 0;
  private online = false;
  private readPaused = false;
  private cancelReadTimer: (() => void) | null = null;
  private readTimerGeneration = 0;
  private readonly stopLifecycle: () => void;
  private readonly listeners = new Set<() => void>();
  private readonly dependencies: Dependencies;
  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
    this.stopLifecycle = dependencies.lifecycle.subscribe(() => {
      this.stopReadTimer();
      // Every physical lifecycle transition ends a staging admission. A resume
      // can never restart its timer or reopen records from cached proof.
      this.owner?.admission?.close();
    });
  }
  getSnapshot = (): WorkspaceSessionSnapshot => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<WorkspaceSessionSnapshot>) {
    this.state = Object.freeze({ ...this.state, ...patch });
    this.updateAutomaticDelivery();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* one view must not block retirement */
      }
    }
  }
  private updateAutomaticDelivery() {
    const owner = this.owner;
    if (!owner?.admission) return;
    foregroundSubmissions(owner.store).configure(
      !this.closed &&
        !owner.retired &&
        this.state.store === owner.store &&
        !this.state.switching &&
        this.state.autoSendEnabled &&
        this.online &&
        this.dependencies.lifecycle.isForeground(),
    );
  }
  setAutoSendEnabled = (store: ScopedWorkspaceStore, enabled: boolean) => {
    const owner = this.owner;
    if (
      typeof enabled !== 'boolean' ||
      !owner?.admission ||
      owner.store !== store ||
      !this.isCurrentScope(store)
    )
      throw new Error('Automatic delivery requires current staging access');
    owner.admission.assertInstalled(store);
    if (this.owner !== owner || !this.isCurrentScope(store))
      throw new Error('Workspace activation was retired');
    this.publish({ autoSendEnabled: enabled });
  };
  private assertAttempt(attempt: number) {
    if (this.closed || attempt !== this.sequence)
      throw new Error('Workspace activation was retired');
  }
  private stopReadTimer() {
    this.readTimerGeneration++;
    this.cancelReadTimer?.();
    this.cancelReadTimer = null;
  }
  private scheduleRead(owner: Owner, immediate = false) {
    this.stopReadTimer();
    if (
      this.owner !== owner ||
      !owner.synchronizer ||
      !owner.admission ||
      owner.refreshing ||
      this.readPaused ||
      !this.online ||
      !this.dependencies.lifecycle.isForeground() ||
      !this.isCurrentScope(owner.store)
    )
      return;
    try {
      owner.admission.assertCurrent();
      const now = owner.admission.options.now!();
      const remaining = Date.parse(owner.admission.expiresAt) - now;
      const backoff = Math.max(0, owner.synchronizer.nextAllowedAt() - now);
      const delay = Math.max(
        1,
        Math.min(remaining, Math.max(immediate ? 0 : 30_000, backoff)),
      );
      const schedule =
        this.dependencies.schedule ??
        ((callback: () => void, delayMs: number) => {
          const timer = setTimeout(callback, delayMs);
          return () => clearTimeout(timer);
        });
      const generation = this.readTimerGeneration;
      this.cancelReadTimer = schedule(() => {
        if (generation !== this.readTimerGeneration || this.owner !== owner)
          return;
        this.cancelReadTimer = null;
        void this.refreshOwner(owner, false);
      }, delay);
    } catch {
      this.retire(owner);
    }
  }
  private async refreshOwner(
    owner: Owner,
    manual: boolean,
  ): Promise<FeedSyncResult> {
    if (
      this.owner !== owner ||
      !owner.synchronizer ||
      !owner.admission ||
      !this.isCurrentScope(owner.store)
    )
      return 'revoked';
    if (owner.refreshing) return 'busy';
    if (
      !this.online ||
      !this.dependencies.lifecycle.isForeground() ||
      (!manual && this.readPaused)
    )
      return 'blocked';
    this.stopReadTimer();
    owner.refreshing = true;
    owner.manualRefresh = manual;
    let finishRead!: (result: FeedSyncResult) => void;
    const completion = new Promise<FeedSyncResult>((resolve) => {
      finishRead = resolve;
    });
    // Publish only after the drain can see this accepted operation. Subscribers
    // can synchronously request a switch or retirement from that publication.
    owner.pendingRead = completion;
    this.publish({
      readSync: {
        paused: this.readPaused,
        refreshing: true,
        lastResult: this.state.readSync?.lastResult ?? null,
      },
    });
    let result: FeedSyncResult = 'error';
    try {
      if (
        this.owner !== owner ||
        !this.isCurrentScope(owner.store) ||
        !this.online ||
        !this.dependencies.lifecycle.isForeground() ||
        (!manual && this.readPaused)
      )
        result = 'blocked';
      else result = await owner.synchronizer.refresh();
    } catch {
      result = 'error';
    } finally {
      owner.refreshing = false;
      owner.manualRefresh = false;
      if (owner.pendingRead === completion) owner.pendingRead = null;
      owner.lastReadResult = result;
      finishRead(result);
      if (this.owner === owner && this.isCurrentScope(owner.store)) {
        this.publish({
          readSync: {
            paused: this.readPaused,
            refreshing: false,
            lastResult: result,
          },
        });
        this.scheduleRead(owner);
      }
    }
    return this.isCurrentScope(owner.store) && this.owner === owner
      ? result
      : 'revoked';
  }
  private release(owner: Owner, revoked: boolean): Promise<void> {
    if (owner.release) return owner.release;
    owner.retired = true;
    foregroundSubmissions(owner.store).close();
    if (this.owner === owner) {
      this.stopReadTimer();
      this.owner = null;
      this.publish({
        store: null,
        devices: null,
        admission: null,
        syncEnabled: false,
        autoSendEnabled: false,
        readSync: null,
        generation: this.state.generation + 1,
      });
    }
    owner.stopStore();
    owner.stopAdmission();
    owner.admission?.close();
    // Retirement hides records synchronously. Persistence cleanup is scoped by
    // the store's activation fence and cannot erase a newer connection.
    const retireStore = revoked ? owner.store.revoke() : owner.store.close();
    owner.release = (async () => {
      try {
        await Promise.all([retireStore, owner.devices?.close()]);
      } finally {
        if (revoked) await owner.store.close();
      }
    })();
    return owner.release;
  }
  private retire(owner: Owner) {
    if (owner.retired) return;
    if (this.owner === owner) {
      this.stopReadTimer();
      this.owner = null;
      this.publish({
        store: null,
        devices: null,
        admission: null,
        syncEnabled: false,
        autoSendEnabled: false,
        readSync: null,
        generation: this.state.generation + 1,
        error: owner.admission
          ? 'Staging access ended. Return to Account & sign-in to verify access again.'
          : 'This workspace is closed. Reopen it before continuing.',
      });
    }
    void this.release(owner, owner.admission !== null).catch(() => undefined);
  }
  private observe(
    store: ScopedWorkspaceStore,
    admission: StagingAdmission | null,
  ): Owner {
    const owner: Owner = {
      store,
      admission,
      synchronizer: null,
      refreshing: false,
      manualRefresh: false,
      pendingRead: null,
      lastReadResult: null,
      readOnlyProjection: readOnlyLeadProjection(admission),
      everAdmittedEditing: false,
      devices: null,
      retired: false,
      stopStore: () => {},
      stopAdmission: () => {},
      release: null,
    };
    owner.stopStore = store.subscribe((change) => {
      if (!store.isActive()) this.retire(owner);
      else if (
        this.owner === owner &&
        !(store.mode === 'fixture' && change === 'navigation-preference')
      )
        this.publish({ generation: this.state.generation + 1 });
    });
    if (admission)
      owner.stopAdmission = admission.subscribeRetirement(() =>
        this.retire(owner),
      );
    return owner;
  }
  private async candidate(
    options: WorkspaceOptions,
    admission: StagingAdmission | null,
    attempt: number,
  ): Promise<{ owner: Owner; syncEnabled: boolean }> {
    let owner: Owner | null = null;
    try {
      this.assertAttempt(attempt);
      admission?.assertCurrent();
      const store = await this.dependencies.open(options);
      owner = this.observe(store, admission);
      this.assertAttempt(attempt);
      if (admission) {
        await admission.install(store);
        const captured = owner;
        owner.synchronizer = projectAdmission(admission)
          ? null
          : admission.createSynchronizer(store, {
              enabled: () =>
                this.owner === captured &&
                !this.closed &&
                !captured.retired &&
                store.isActive() &&
                (captured.manualRefresh || !this.readPaused),
              online: () =>
                this.online && this.dependencies.lifecycle.isForeground(),
              limit: 100,
            });
      } else await this.dependencies.seed(store);
      this.assertAttempt(attempt);
      admission?.assertCurrent();
      if (owner.retired || !store.isActive())
        throw new Error('Workspace is closed');
      // An authenticated read grant does not imply settings, draft or device grants.
      const settings = store.can('settings:read', 'workspace')
        ? await store.getSettings()
        : { syncEnabled: false };
      this.assertAttempt(attempt);
      admission?.assertCurrent();
      if (!admission) owner.devices = this.dependencies.devices(options);
      return { owner, syncEnabled: settings.syncEnabled };
    } catch (error) {
      if (owner)
        await this.release(owner, admission !== null).catch(() => undefined);
      else admission?.close();
      throw error;
    }
  }
  private async transition(
    kind: 'fixture' | 'staging',
    account: number,
    projectId?: string,
    rememberFixture = false,
  ) {
    if (this.closed || this.state.switching)
      throw new Error('Workspace is busy');
    if (kind === 'staging' && !this.online)
      throw new Error('Connect before opening a verified workspace');
    const scope = this.dependencies.fixtures[account];
    if (!scope) throw new Error('Unknown test workspace');
    const attempt = ++this.sequence;
    const previous = this.owner;
    let next: Owner | null = null;
    let drained = false;
    this.stopReadTimer();
    this.publish({ switching: true, error: null });
    try {
      // A failed voluntary drain leaves the same editor and raw input mounted.
      // An already accepted read may finish under its captured authority while
      // the old view is hidden. No new refresh can start during this drain.
      try {
        await previous?.pendingRead;
        if (previous) await foregroundSubmissions(previous.store).settle();
        await previous?.store.flush();
      } catch (error) {
        if (
          !previous?.admission ||
          !previous.readOnlyProjection ||
          previous.everAdmittedEditing ||
          // The intrinsic core history is mandatory. A missing signal cannot
          // classify a possibly edited store as a disposable read-only cache.
          previous.store.hasEverAdmittedEdit !== false
        )
          throw error;
        // This owner has never admitted editor work. Retire the whole read
        // admission and revoke only its confirmed cache instead of clearing a
        // failure barrier or reusing the old grant. Drafts/outbox remain stored.
        await this.release(previous, true);
      }
      drained = true;
      this.assertAttempt(attempt);
      let admission: StagingAdmission | null = null;
      if (kind === 'staging') {
        if (projectId === undefined)
          admission = await this.dependencies.loadAdmission();
        else {
          if (!this.dependencies.loadProjectGateAdmission)
            throw new Error('Project gate access is not configured');
          admission =
            await this.dependencies.loadProjectGateAdmission(projectId);
          if (
            !projectAdmission(admission) ||
            admission.projectId !== projectId
          ) {
            admission.close();
            throw new Error(
              'The admitted project did not match the selected project',
            );
          }
        }
      }
      let prepared;
      try {
        this.assertAttempt(attempt);
        prepared = await this.candidate(
          admission?.options ?? { scope, access: { kind: 'fixture' } },
          admission,
          attempt,
        );
      } catch (error) {
        admission?.close();
        throw error;
      }
      next = prepared.owner;
      this.assertAttempt(attempt);
      if (previous) await this.release(previous, false);
      this.assertAttempt(attempt);
      next.admission?.assertCurrent();
      if (next.retired || !next.store.isActive())
        throw new Error('Workspace is closed');
      if (rememberFixture && this.dependencies.fixturePreference) {
        await this.dependencies.fixturePreference
          .write(account)
          .catch(() => undefined);
        this.assertAttempt(attempt);
        if (next.retired || !next.store.isActive())
          throw new Error('Workspace is closed');
      }
      this.owner = next;
      this.publish({
        store: next.store,
        devices: next.devices,
        kind,
        account,
        admission: next.admission
          ? Object.freeze({
              recordCount: next.admission.recordCount,
              observedAt: next.admission.observedAt,
              expiresAt: next.admission.expiresAt,
              ...(projectAdmission(next.admission)
                ? { projectId: next.admission.projectId }
                : {}),
            })
          : null,
        syncEnabled: prepared.syncEnabled,
        autoSendEnabled: false,
        readSync: next.synchronizer
          ? { paused: this.readPaused, refreshing: false, lastResult: null }
          : null,
        error: null,
        generation: this.state.generation + 1,
      });
    } catch (error) {
      if (next)
        await this.release(next, next.admission !== null).catch(
          () => undefined,
        );
      if (!this.closed && attempt === this.sequence) {
        const retained =
          previous !== null && !previous.retired && previous.store.isActive();
        if (!retained && this.owner === previous) this.owner = null;
        this.publish({
          ...(!retained
            ? {
                store: null,
                devices: null,
                admission: null,
                syncEnabled: false,
                autoSendEnabled: false,
                readSync: null,
              }
            : {}),
          error: !drained
            ? 'Some changes could not be saved. This workspace is still open; retry saving before switching.'
            : kind === 'fixture' &&
                error instanceof WorkspaceInitializationError
              ? `The workspace could not be opened. Your saved drafts have not been replaced. Storage stage: ${error.stage}.`
              : 'The workspace could not be opened. Your saved drafts have not been replaced. Try again after access and storage are available.',
        });
      }
      throw error;
    } finally {
      if (!this.closed && attempt === this.sequence) {
        this.publish({
          switching: false,
          ...(this.owner?.synchronizer
            ? {
                readSync: {
                  paused: this.readPaused,
                  refreshing: this.owner.refreshing,
                  lastResult: this.owner.lastReadResult,
                },
              }
            : {}),
        });
        if (this.owner) this.scheduleRead(this.owner);
      }
    }
  }
  start = () =>
    this.dependencies.fixturePreference
      ? this.dependencies.fixturePreference
          .read()
          .catch(() => 0)
          .then((account) =>
            this.transition(
              'fixture',
              Number.isInteger(account) && this.dependencies.fixtures[account]
                ? account
                : 0,
            ),
          )
      : this.transition('fixture', 0);
  openStaging = () => this.transition('staging', this.state.account);
  openStagingProject = (projectId: string) => {
    if (
      typeof projectId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        projectId,
      )
    )
      return Promise.reject(
        new Error('Select a valid project before opening its gate'),
      );
    return this.transition('staging', this.state.account, projectId);
  };
  returnToFixture = () => this.transition('fixture', this.state.account);
  switchAccount = () =>
    this.transition(
      'fixture',
      (this.state.account + 1) % this.dependencies.fixtures.length,
      undefined,
      true,
    );
  setOnline = (online: boolean) => {
    if (this.closed) return;
    const changed = this.online !== online;
    this.online = online;
    this.updateAutomaticDelivery();
    if (!online) this.stopReadTimer();
    else if (changed && this.owner) this.scheduleRead(this.owner, true);
  };
  setStagingReadsPaused = (paused: boolean) => {
    const owner = this.owner;
    if (
      typeof paused !== 'boolean' ||
      !owner?.synchronizer ||
      !this.isCurrentScope(owner.store)
    )
      throw new Error('Staging lead updates are not available');
    this.readPaused = paused;
    this.stopReadTimer();
    this.publish({
      readSync: {
        paused,
        refreshing: owner.refreshing,
        lastResult: this.state.readSync?.lastResult ?? null,
      },
    });
    if (!paused) this.scheduleRead(owner, true);
  };
  refreshStagingLeads = (): Promise<FeedSyncResult> => {
    const owner = this.owner;
    return owner?.synchronizer
      ? this.refreshOwner(owner, true)
      : Promise.resolve('revoked');
  };
  /** Imperative composition boundary only. Runtime authority is never added
   * to snapshots or serialized. Callers must keep using the returned live
   * handle's guards; obtaining it grants no draft or command capability. */
  getStagingReadAdmission = (
    store: ScopedWorkspaceStore,
  ): LeadReadV2Admission => {
    const owner = this.owner;
    const admission = owner?.admission;
    const unavailable = () =>
      new Error('Current staging lead access is not available');
    if (
      !owner ||
      !admission ||
      projectAdmission(admission) ||
      !this.isCurrentScope(store) ||
      this.owner !== owner ||
      owner.store !== store ||
      this.state.kind !== 'staging' ||
      this.state.store !== store
    )
      throw unavailable();
    try {
      admission.assertInstalled(store);
      // Liveness checks can synchronously retire an expired owner and notify
      // subscribers. Recheck the captured identities after that boundary.
      if (
        !this.isCurrentScope(store) ||
        this.owner !== owner ||
        owner.admission !== admission ||
        this.state.kind !== 'staging' ||
        this.state.store !== store
      )
        throw unavailable();
      return admission;
    } catch {
      throw unavailable();
    }
  };
  getProjectGateReadAdmission = (
    store: ScopedWorkspaceStore,
  ): ProjectGateReadAdmission => {
    const owner = this.owner;
    const admission = owner?.admission;
    const unavailable = () =>
      new Error('Current project gate access is not available');
    if (
      !owner ||
      !admission ||
      !projectAdmission(admission) ||
      !this.isCurrentScope(store) ||
      this.owner !== owner ||
      owner.store !== store ||
      this.state.kind !== 'staging' ||
      this.state.store !== store
    )
      throw unavailable();
    try {
      admission.assertInstalled(store);
      // Liveness checks can synchronously retire an expired owner and notify
      // subscribers. Recheck the captured identities after that boundary.
      if (
        !this.isCurrentScope(store) ||
        this.owner !== owner ||
        owner.admission !== admission ||
        this.state.kind !== 'staging' ||
        this.state.store !== store
      )
        throw unavailable();
      return admission;
    } catch {
      throw unavailable();
    }
  };
  /** Later editor integration must call this before accepting any editing
   * authority/work into this owner. It is deliberately sticky through expiry. */
  noteEditingAdmitted = (store: ScopedWorkspaceStore) => {
    if (!this.isCurrentScope(store) || this.owner?.store !== store)
      throw new Error('Workspace activation was retired');
    this.owner.everAdmittedEditing = true;
  };
  isCurrentScope = (
    store: ScopedWorkspaceStore | null,
    devices?: DeviceServices | null,
    generation?: number,
  ) =>
    !this.closed &&
    !this.state.switching &&
    store !== null &&
    this.owner?.store === store &&
    !this.owner.retired &&
    store.isActive() &&
    (devices === undefined || this.owner.devices === devices) &&
    (generation === undefined || this.state.generation === generation);
  async setSyncEnabled(value: boolean) {
    const owner = this.owner;
    if (
      !owner ||
      !this.isCurrentScope(owner.store) ||
      !owner.store.can('settings:write', 'workspace')
    )
      throw new Error('Settings access is not available');
    await owner.store.setSyncEnabled(value);
    if (this.isCurrentScope(owner.store)) this.publish({ syncEnabled: value });
  }
  refreshView = () => {
    if (!this.closed) this.publish({ generation: this.state.generation + 1 });
  };
  async dispose() {
    if (this.closed) return;
    this.closed = true;
    this.stopReadTimer();
    this.stopLifecycle();
    this.sequence++;
    const owner = this.owner;
    this.owner = null;
    this.listeners.clear();
    this.state = {
      ...this.state,
      store: null,
      devices: null,
      admission: null,
      autoSendEnabled: false,
      readSync: null,
      switching: false,
    };
    if (owner) await this.release(owner, owner.admission !== null);
  }
}
