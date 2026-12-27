import { ProjectGateCommandAuthority } from './project-gate-command-authority';
import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport';
import { ProjectSiteReportCommandAuthority } from './project-site-report-command-authority';
import { ProjectCommandAuthority } from './project-command-authority';
import { sameOriginal, type Command, type Entry } from './outbox';
import { createSyncWorker, type CanonicalTransport } from './sync-worker';
import { openWorkspaceCommandStore } from './workspace-command-registry';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandStore,
} from './workspace-command-types';
import type { ScopedWorkspaceStore } from './workspace-types';

type Family = 'gate_add' | 'site_report';
type Environment = Readonly<{ online(): boolean }>;
type Dependencies = Readonly<{
  store: ScopedWorkspaceStore;
  parent: ProjectGateReadAdmission;
  now(): number;
}>;
type Operation = Readonly<{
  action: 'commit' | 'receipt';
  original: Command;
  environment: Environment;
  assertCurrent(): void;
  transport: CanonicalTransport;
}>;
const owners = new WeakMap<ScopedWorkspaceStore, ProjectCommandRuntime>();

export function openProjectCommandRuntime(dependencies: Dependencies) {
  dependencies.parent.assertInstalled(dependencies.store);
  const previous = owners.get(dependencies.store);
  if (previous) {
    previous.assertParent(dependencies.parent);
    return previous;
  }
  const runtime = new ProjectCommandRuntime(dependencies);
  owners.set(dependencies.store, runtime);
  return runtime;
}

/** One command registry owner and one existing worker for both closed project
 * families. Controllers contribute exact runtime grants; this owner never
 * requests admission, opens drafts, polls or dispatches a second queued ID. */
export class ProjectCommandRuntime {
  readonly gate: ProjectGateCommandAuthority;
  readonly report: ProjectSiteReportCommandAuthority;
  readonly commands: WorkspaceCommandStore;
  private readonly authority: ProjectCommandAuthority;
  private readonly worker: ReturnType<typeof createSyncWorker>;
  private readonly transports = new Map<Family, CanonicalTransport>();
  private operation: Operation | null = null;
  private closed = false;
  private stopParent = () => {};
  private stopStore = () => {};

  constructor(private readonly dependencies: Dependencies) {
    const { store, parent } = dependencies;
    parent.assertInstalled(store);
    this.gate = new ProjectGateCommandAuthority(store, parent);
    this.report = new ProjectSiteReportCommandAuthority(store, parent);
    this.authority = new ProjectCommandAuthority({
      gate: this.gate,
      report: this.report,
    });
    this.commands = openWorkspaceCommandStore(
      store,
      parent.options,
      this.authority,
    );
    const targeted = {
      ...this.commands,
      next: async (now: number) => {
        const operation = this.operation;
        if (!operation || operation.action !== 'commit') return null;
        const entry = await this.commands.get(operation.original.id);
        this.assertOperation(operation);
        return entry &&
          sameOriginal(entry, operation.original) &&
          entry.state === 'queued' &&
          entry.nextAttemptAt <= now
          ? entry
          : null;
      },
    };
    const transport: CanonicalTransport = {
      send: async (entry) => {
        const operation = this.forEntry(entry, 'commit');
        const result = await operation.transport.send(entry);
        this.assertOperation(operation);
        return result;
      },
      lookup: async (entry) => {
        const operation = this.forEntry(entry, 'receipt');
        const result = await operation.transport.lookup(entry);
        this.assertOperation(operation);
        return result;
      },
    };
    this.worker = createSyncWorker(targeted, transport, {
      active: () => this.isActive(),
      enabled: () => this.operation !== null,
      online: () => this.operation?.environment.online() === true,
      now: dependencies.now,
      maySend: (entry) => this.mayOperate(entry, 'commit'),
      mayReadReceipt: (entry) => this.mayOperate(entry, 'receipt'),
    });
    try {
      const stopParent = parent.subscribeRetirement(() => this.close());
      if (this.closed) stopParent();
      else this.stopParent = stopParent;
      this.assertCurrent();
      const stopStore = store.subscribe(() => {
        if (!this.isActive()) this.close();
      });
      if (this.closed) stopStore();
      else this.stopStore = stopStore;
      this.assertCurrent();
    } catch (error) {
      this.close();
      throw error;
    }
  }
  assertParent(parent: ProjectGateReadAdmission) {
    if (parent !== this.dependencies.parent)
      throw new WorkspaceCommandAccessError();
    this.assertCurrent();
  }
  assertCurrent = () => {
    if (this.closed) throw new WorkspaceCommandAccessError();
    this.dependencies.parent.assertInstalled(this.dependencies.store);
    this.authority.assertCurrent();
  };
  isOperating() {
    this.assertCurrent();
    return this.operation !== null;
  }
  private isActive() {
    try {
      this.assertCurrent();
      return true;
    } catch {
      return false;
    }
  }
  register(family: Family, transport: CanonicalTransport): () => void {
    this.assertCurrent();
    if (
      !['gate_add', 'site_report'].includes(family) ||
      typeof transport?.send !== 'function' ||
      typeof transport.lookup !== 'function' ||
      this.transports.has(family)
    )
      throw new WorkspaceCommandAccessError();
    const captured = Object.freeze({
      send: transport.send.bind(transport),
      lookup: transport.lookup.bind(transport),
    });
    this.transports.set(family, captured);
    return () => {
      if (this.transports.get(family) === captured)
        this.transports.delete(family);
    };
  }
  private assertOperation(operation: Operation) {
    this.assertCurrent();
    if (
      this.operation !== operation ||
      !operation.environment.online() ||
      this.transports.get(operation.original.operation as Family) !==
        operation.transport
    )
      throw new WorkspaceCommandAccessError();
    operation.assertCurrent();
    this.assertCurrent();
  }
  private forEntry(entry: Entry, action: Operation['action']) {
    const operation = this.operation;
    if (
      !operation ||
      operation.action !== action ||
      !sameOriginal(entry, operation.original)
    )
      throw new WorkspaceCommandAccessError();
    this.assertOperation(operation);
    return operation;
  }
  private mayOperate(entry: Entry, action: Operation['action']) {
    try {
      this.forEntry(entry, action);
      return true;
    } catch {
      return false;
    }
  }
  async operate(
    action: Operation['action'],
    original: Command,
    environment: Environment,
    assertCurrent: () => void,
  ) {
    this.assertCurrent();
    assertCurrent();
    if (this.operation) throw new WorkspaceCommandAccessError();
    if (
      original.operation !== 'gate_add' &&
      original.operation !== 'site_report'
    )
      throw new WorkspaceCommandAccessError();
    const transport = this.transports.get(original.operation);
    if (!transport) throw new WorkspaceCommandAccessError();
    const operation = Object.freeze({
      action,
      original: Object.freeze({
        scope: Object.freeze({ ...original.scope }),
        id: original.id,
        operation: original.operation,
        body: original.body,
      }),
      environment,
      assertCurrent,
      transport,
    });
    this.operation = operation;
    try {
      this.assertOperation(operation);
      const result =
        action === 'commit'
          ? await this.worker.drainOne()
          : await this.worker.recover(original.id);
      this.assertOperation(operation);
      return result;
    } finally {
      if (this.operation === operation) this.operation = null;
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopParent();
    this.stopStore();
    this.authority.close();
    this.transports.clear();
  }
}
