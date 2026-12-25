import type { LeadReadAdmission } from '../auth/lead-snapshot-transport.ts';
import type { DeviceServices } from '../platform/device-types.ts';
import type { Scope } from './outbox.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
} from './workspace-types.ts';

export type WorkspaceAdmissionInfo = Readonly<{
  recordCount: number;
  observedAt: string;
  expiresAt: string;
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
  generation: number;
}>;
type Dependencies = Readonly<{
  fixtures: readonly Scope[];
  open(options: WorkspaceOptions): Promise<ScopedWorkspaceStore>;
  seed(store: ScopedWorkspaceStore): Promise<void>;
  devices(options: WorkspaceOptions): DeviceServices;
  loadAdmission(): Promise<LeadReadAdmission>;
}>;
type Owner = {
  store: ScopedWorkspaceStore;
  devices: DeviceServices | null;
  admission: LeadReadAdmission | null;
  retired: boolean;
  stopStore: () => void;
  stopAdmission: () => void;
  release: Promise<void> | null;
};

export const emptyWorkspaceSession: WorkspaceSessionSnapshot = Object.freeze({
  store: null,
  devices: null,
  kind: 'fixture',
  account: 0,
  admission: null,
  error: null,
  switching: false,
  syncEnabled: false,
  generation: 0,
});

/** Owns one existing workspace connection. It does not store records, issue
 * authority, replay commands or create a second synchronization engine. */
export class WorkspaceSession {
  private state = emptyWorkspaceSession;
  private owner: Owner | null = null;
  private closed = false;
  private sequence = 0;
  private readonly listeners = new Set<() => void>();
  private readonly dependencies: Dependencies;
  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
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
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* one view must not block retirement */
      }
    }
  }
  private assertAttempt(attempt: number) {
    if (this.closed || attempt !== this.sequence)
      throw new Error('Workspace activation was retired');
  }
  private release(owner: Owner, revoked: boolean): Promise<void> {
    if (owner.release) return owner.release;
    owner.retired = true;
    if (this.owner === owner) {
      this.owner = null;
      this.publish({
        store: null,
        devices: null,
        admission: null,
        syncEnabled: false,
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
      this.owner = null;
      this.publish({
        store: null,
        devices: null,
        admission: null,
        syncEnabled: false,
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
    admission: LeadReadAdmission | null,
  ): Owner {
    const owner: Owner = {
      store,
      admission,
      devices: null,
      retired: false,
      stopStore: () => {},
      stopAdmission: () => {},
      release: null,
    };
    owner.stopStore = store.subscribe(() => {
      if (!store.isActive()) this.retire(owner);
      else if (this.owner === owner)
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
    admission: LeadReadAdmission | null,
    attempt: number,
  ): Promise<{ owner: Owner; syncEnabled: boolean }> {
    let owner: Owner | null = null;
    try {
      this.assertAttempt(attempt);
      admission?.assertCurrent();
      const store = await this.dependencies.open(options);
      owner = this.observe(store, admission);
      this.assertAttempt(attempt);
      if (admission) await admission.install(store);
      else await this.dependencies.seed(store);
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
  private async transition(kind: 'fixture' | 'staging', account: number) {
    if (this.closed || this.state.switching)
      throw new Error('Workspace is busy');
    const scope = this.dependencies.fixtures[account];
    if (!scope) throw new Error('Unknown test workspace');
    const attempt = ++this.sequence;
    const previous = this.owner;
    let next: Owner | null = null;
    let drained = false;
    this.publish({ switching: true, error: null });
    try {
      // A failed voluntary drain leaves the same editor and raw input mounted.
      await previous?.store.flush();
      drained = true;
      this.assertAttempt(attempt);
      const admission =
        kind === 'staging' ? await this.dependencies.loadAdmission() : null;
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
            })
          : null,
        syncEnabled: prepared.syncEnabled,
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
              }
            : {}),
          error: !drained
            ? 'Some changes could not be saved. This workspace is still open; retry saving before switching.'
            : 'The workspace could not be opened. Your saved drafts have not been replaced. Try again after access and storage are available.',
        });
      }
      throw error;
    } finally {
      if (!this.closed && attempt === this.sequence)
        this.publish({ switching: false });
    }
  }
  start = () => this.transition('fixture', 0);
  openStaging = () => this.transition('staging', this.state.account);
  returnToFixture = () => this.transition('fixture', this.state.account);
  switchAccount = () =>
    this.transition(
      'fixture',
      (this.state.account + 1) % this.dependencies.fixtures.length,
    );
  isCurrentScope = (
    store: ScopedWorkspaceStore | null,
    devices?: DeviceServices | null,
  ) =>
    !this.closed &&
    !this.state.switching &&
    store !== null &&
    this.owner?.store === store &&
    !this.owner.retired &&
    store.isActive() &&
    (devices === undefined || this.owner.devices === devices);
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
    this.sequence++;
    const owner = this.owner;
    this.owner = null;
    this.listeners.clear();
    this.state = {
      ...this.state,
      store: null,
      devices: null,
      admission: null,
      switching: false,
    };
    if (owner) await this.release(owner, owner.admission !== null);
  }
}
