import { foregroundSubmissions } from './foreground-submissions';
import {
  parseUniversalProjectGateBody,
  type UniversalProjectGatePurpose,
} from '@business-os/core/universal-project-gate-admission';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import type {
  ProjectGateReadAdmission,
  ScopedProjectGateAdmission,
} from '../auth/project-gate-admission-transport';
import type { ProjectGateRequestAuthorityResolver } from '../auth/project-gate-v2-transport';
import {
  admitProjectGateDraft,
  discoverProjectGateDrafts,
  type ProjectGateDraftDirectory,
} from './project-gate-draft-admission';
import {
  ProjectGateCommandAuthority,
  type ProjectGateCommandGrant,
} from './project-gate-command-authority';
import { PROJECT_GATE_DRAFT_MODULE } from './project-gate-draft-data';
import { sameOriginal, type Command, type Entry } from './outbox';
import { createSyncWorker, type CanonicalTransport } from './sync-worker';
import { openWorkspaceCommandStore } from './workspace-command-registry';
import type { WorkspaceCommandStore } from './workspace-command-types';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
  WorkspaceProjectGateDraftHandle,
} from './workspace-types';

export type ProjectGateSubmissionView = Readonly<{
  id: string;
  state: Entry['state'] | 'prepared';
}>;
export type ProjectGateEnvironment = Readonly<{
  online(): boolean;
  holdTransaction(): () => void;
}>;
export type ProjectGateEditor = Readonly<{
  projectId: string;
  draftId: string;
  draft: WorkspaceProjectGateDraftHandle;
  assertCurrent(): void;
  submission(): ProjectGateSubmissionView | null;
  submissionFields(): WorkspaceData | null;
  submit(
    fields: WorkspaceData,
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateSubmissionView>;
  cancel(
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateSubmissionView>;
}>;
export type ProjectGateReceiptRecovery = Readonly<{
  assertCurrent(): void;
  nextPage(): Promise<
    Readonly<{ entries: readonly ProjectGateSubmissionView[]; done: boolean }>
  >;
  check(
    id: string,
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateSubmissionView>;
}>;
type Dependencies = Readonly<{
  store: ScopedWorkspaceStore;
  parent: ProjectGateReadAdmission;
  loadAdmission(
    purpose: UniversalProjectGatePurpose,
  ): Promise<ScopedProjectGateAdmission>;
  createTransport(
    authorize: ProjectGateRequestAuthorityResolver,
  ): CanonicalTransport;
  requestId(): string;
  now(): number;
}>;
type EditorSlot = {
  admission: ScopedProjectGateAdmission;
  registration: ProjectGateCommandGrant;
  editor: ProjectGateEditor;
  submissionId: string;
  original: Command | null;
  view: ProjectGateSubmissionView | null;
  submitting: Promise<ProjectGateSubmissionView> | null;
};
type RecoverySlot = {
  admission: ScopedProjectGateAdmission;
  registration: ProjectGateCommandGrant;
  recovery: ProjectGateReceiptRecovery;
};
type Operation = {
  action: 'commit' | 'receipt';
  original: Command;
  admission: ScopedProjectGateAdmission;
  registration: ProjectGateCommandGrant;
  environment: ProjectGateEnvironment;
};
export class ProjectGateWorkflowError extends Error {
  constructor(
    public readonly code:
      | 'busy'
      | 'access-ended'
      | 'offline'
      | 'immutable'
      | 'inspection-changed'
      | 'unavailable',
  ) {
    super(
      code === 'busy'
        ? 'A gate-entry action is already running.'
        : code === 'offline'
          ? 'Connect to request fresh project access.'
          : code === 'immutable'
            ? 'This submission already has its original values.'
            : code === 'inspection-changed'
              ? 'The saved-submission list changed. Open it again to continue.'
              : code === 'access-ended'
                ? 'Project gate access has ended.'
                : 'This gate-entry action could not finish. Retained work is unchanged.',
    );
    this.name = 'ProjectGateWorkflowError';
  }
}
const owners = new WeakMap<ScopedWorkspaceStore, ProjectGateWorkspace>();
export function openProjectGateWorkspace(
  dependencies: Dependencies,
): ProjectGateWorkspace {
  dependencies.parent.assertInstalled(dependencies.store);
  const previous = owners.get(dependencies.store);
  if (previous) {
    previous.assertParent(dependencies.parent);
    return previous;
  }
  const owner = new ProjectGateWorkspace(dependencies);
  owners.set(dependencies.store, owner);
  return owner;
}

/** Exact-project coordinator using the existing encrypted workspace, command
 * registry, serialized write queue and SyncWorker. Nothing dispatches on mount. */
export class ProjectGateWorkspace {
  private readonly authority: ProjectGateCommandAuthority;
  private readonly commands: WorkspaceCommandStore;
  private readonly worker: ReturnType<typeof createSyncWorker>;
  private readonly editors = new Map<string, EditorSlot>();
  private readonly listeners = new Set<() => void>();
  private readonly stops = new Set<() => void>();
  private recoverySlot: RecoverySlot | null = null;
  private directory: ProjectGateDraftDirectory | null = null;
  private directoryAdmission: ScopedProjectGateAdmission | null = null;
  private currentDraftId: string | null = null;
  private busy = false;
  private closed = false;
  private operation: Operation | null = null;
  private inspectionOwner: symbol | null = null;
  private stopParent = () => {};
  private stopStore = () => {};
  constructor(private readonly dependencies: Dependencies) {
    const { store, parent } = dependencies;
    parent.assertInstalled(store);
    this.authority = new ProjectGateCommandAuthority(store, parent);
    this.commands = openWorkspaceCommandStore(
      store,
      parent.options,
      this.authority,
    );
    this.worker = createSyncWorker(
      {
        ...this.commands,
        next: async (now) => {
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
      },
      dependencies.createTransport(this.authorizeRequest),
      {
        active: () => this.isActive(),
        enabled: () => this.operation !== null,
        online: () => this.operation?.environment.online() === true,
        now: dependencies.now,
        maySend: (entry) => this.mayOperate(entry, 'commit'),
        mayReadReceipt: (entry) => this.mayOperate(entry, 'receipt'),
      },
    );
    try {
      const stopParent = parent.subscribeRetirement(() => this.close());
      if (this.closed) stopParent();
      else this.stopParent = stopParent;
      this.assertCurrent();
      const stopStore = store.subscribe(() => {
        if (!this.isActive()) this.close();
        else this.emit();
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
      throw new ProjectGateWorkflowError('access-ended');
    this.assertCurrent();
  }
  private assertCurrent() {
    if (this.closed) throw new ProjectGateWorkflowError('access-ended');
    this.dependencies.parent.assertInstalled(this.dependencies.store);
    this.authority.assertCurrent();
  }
  private isActive() {
    try {
      this.assertCurrent();
      return true;
    } catch {
      return false;
    }
  }
  private emit() {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* Views cannot change accepted work. */
      }
    }
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  isBusy() {
    return this.busy;
  }
  editor(draftId: string): ProjectGateEditor | null {
    this.assertCurrent();
    // The exact retired handle is needed to discard only its own failed input.
    // Every field/submission accessor still checks its lifetime independently.
    return this.editors.get(draftId)?.editor ?? null;
  }
  currentEditor(): ProjectGateEditor | null {
    this.assertCurrent();
    // Same live workspace memory only. Navigation must not hide the exact
    // failed-input editor behind a flush that its own recovery UI fixes.
    return this.currentDraftId ? this.editor(this.currentDraftId) : null;
  }
  receiptRecovery(): ProjectGateReceiptRecovery | null {
    this.assertCurrent();
    return this.recoverySlot?.recovery ?? null;
  }
  private assertGrant(
    admission: ScopedProjectGateAdmission,
    grant: ProjectGateCommandGrant,
  ) {
    this.assertCurrent();
    admission.assertParent(this.dependencies.parent);
    grant.assertCurrent();
  }
  private assertOperation(operation: Operation) {
    this.assertGrant(operation.admission, operation.registration);
    if (this.operation !== operation || !operation.environment.online())
      throw new ProjectGateWorkflowError('access-ended');
  }
  private mayOperate(entry: Entry, action: Operation['action']) {
    try {
      const operation = this.operation;
      if (
        !operation ||
        operation.action !== action ||
        !sameOriginal(entry, operation.original)
      )
        return false;
      this.assertOperation(operation);
      return true;
    } catch {
      return false;
    }
  }
  private authorizeRequest: ProjectGateRequestAuthorityResolver = (
    entry,
    action,
  ) => {
    const operation = this.operation;
    if (
      !operation ||
      operation.action !== action ||
      !sameOriginal(entry, operation.original)
    )
      throw new ProjectGateWorkflowError('access-ended');
    this.assertOperation(operation);
    const delivery = this.authority.captureDelivery(entry, action);
    return Object.freeze({
      origin: delivery.origin,
      expected: delivery.expected,
      assertCurrent: () => {
        this.assertOperation(operation);
        delivery.assertCurrent();
      },
      subscribeRetirement: delivery.subscribeRetirement,
    });
  };
  private async run<T>(
    environment: ProjectGateEnvironment,
    action: () => Promise<T>,
    finalGuard?: (value: T) => void,
  ): Promise<T> {
    this.assertCurrent();
    if (this.busy) throw new ProjectGateWorkflowError('busy');
    this.busy = true;
    let release = () => {};
    let result: T;
    try {
      release = environment.holdTransaction();
      this.assertCurrent();
      this.emit();
      this.assertCurrent();
      result = await action();
      this.assertCurrent();
      finalGuard?.(result);
    } finally {
      this.operation = null;
      this.busy = false;
      try {
        release();
      } finally {
        this.emit();
      }
    }
    this.assertCurrent();
    finalGuard?.(result);
    return result;
  }
  private view(entry: Entry): ProjectGateSubmissionView {
    return Object.freeze({ id: entry.id, state: entry.state });
  }
  private nextId(other?: string) {
    const id = universalLeadIdentitySchema.parse(this.dependencies.requestId());
    if (id === other) throw new ProjectGateWorkflowError('unavailable');
    return id;
  }
  async newEntry(
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateEditor> {
    const editor = await this.openEditor(
      this.nextId(),
      environment,
      false,
      true,
    );
    editor.assertCurrent();
    return editor;
  }
  async openEditor(
    draftId: string,
    environment: ProjectGateEnvironment,
    refresh = false,
    requireNew = false,
  ): Promise<ProjectGateEditor> {
    universalLeadIdentitySchema.parse(draftId);
    const previous = this.editors.get(draftId);
    if (previous && !refresh && !requireNew) {
      previous.editor.assertCurrent();
      return previous.editor;
    }
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online())
          throw new ProjectGateWorkflowError('offline');
        await this.dependencies.store.flush();
        this.assertCurrent();
        // Receipt recovery is a separate explicit path and must not discover a
        // draft's current binding under historical authorization.
        this.recoverySlot?.registration.close();
        this.recoverySlot?.admission.close();
        this.recoverySlot = null;
        this.directory?.close();
        this.directoryAdmission?.close();
        this.directory = null;
        this.directoryAdmission = null;
        const admission = await this.dependencies.loadAdmission('command');
        let registration: ProjectGateCommandGrant | undefined;
        let draft: WorkspaceProjectGateDraftHandle | undefined;
        try {
          admission.assertParent(this.dependencies.parent);
          const proof = admission.proof();
          if (
            proof.purpose !== 'command' ||
            proof.authority.target.projectId !==
              this.dependencies.parent.projectId
          )
            throw new ProjectGateWorkflowError('unavailable');
          registration = this.authority.admitGrant(admission, { draftId });
          draft = admitProjectGateDraft(
            this.dependencies.store,
            this.dependencies.parent,
            admission,
            draftId,
          );
          const lookup = registration;
          const lookupGuard = () => {
            this.assertGrant(admission, lookup);
            draft!.assertCurrent();
          };
          const linkedId = await this.commands.submissionForDraft(
            draftId,
            lookupGuard,
          );
          lookupGuard();
          const submissionId = linkedId ?? this.nextId(draftId);
          registration = this.authority.admitGrant(admission, {
            draftId,
            submissionId,
          });
          const captured = { admission, registration, draft };
          const assertCurrent = () => {
            this.assertGrant(captured.admission, captured.registration);
            captured.draft.assertCurrent();
          };
          const retained = linkedId ? await this.commands.get(linkedId) : null;
          assertCurrent();
          if (linkedId && !retained)
            throw new ProjectGateWorkflowError('unavailable');
          const saved = await this.dependencies.store.getDraftState(
            PROJECT_GATE_DRAFT_MODULE,
            draftId,
          );
          assertCurrent();
          if (requireNew && (retained || saved.revision !== null))
            throw new ProjectGateWorkflowError('unavailable');
          if (!saved.draft && !retained) {
            const seed = this.dependencies.store.createDraftEditor(
              PROJECT_GATE_DRAFT_MODULE,
              draftId,
              saved.revision,
            );
            try {
              await seed.save({ kind: '', description: '', notes: '' });
              assertCurrent();
            } catch (error) {
              await seed.discard().catch(() => undefined);
              throw error;
            } finally {
              seed.close();
            }
          }
          const slot = {} as EditorSlot;
          const editor: ProjectGateEditor = Object.freeze({
            projectId: this.dependencies.parent.projectId,
            draftId,
            draft,
            assertCurrent,
            submission: () => {
              assertCurrent();
              return slot.view;
            },
            submissionFields: () => {
              assertCurrent();
              return slot.original
                ? Object.freeze({
                    ...parseUniversalProjectGateBody(slot.original.body).values,
                  })
                : null;
            },
            submit: (fields, current) => this.submit(slot, fields, current),
            cancel: (current) => this.cancel(slot, current),
          });
          Object.assign(slot, {
            admission,
            registration,
            editor,
            submissionId,
            original: retained
              ? Object.freeze({
                  scope: retained.scope,
                  id: retained.id,
                  operation: retained.operation,
                  body: retained.body,
                })
              : null,
            view: retained ? this.view(retained) : null,
            submitting: null,
          });
          assertCurrent();
          this.editors.set(draftId, slot);
          this.currentDraftId = draftId;
          this.stops.add(admission.subscribeRetirement(() => this.emit()));
          this.emit();
          assertCurrent();
          return editor;
        } catch (error) {
          draft?.close();
          registration?.close();
          admission.close();
          throw error;
        }
      },
      (editor) => editor.assertCurrent(),
    );
    opened.assertCurrent();
    return opened;
  }
  private submit(
    slot: EditorSlot,
    fields: WorkspaceData,
    environment: ProjectGateEnvironment,
    registerForReconnect = true,
  ): Promise<ProjectGateSubmissionView> {
    if (slot.submitting) return slot.submitting;
    slot.editor.assertCurrent();
    const startedOffline = !environment.online();
    const prepared = parseUniversalProjectGateBody(
      JSON.stringify({
        operation: 'gate_add',
        projectId: slot.editor.projectId,
        target: {},
        values: fields,
      }),
    );
    if (slot.original) {
      const prior = parseUniversalProjectGateBody(slot.original.body);
      if (
        prior.projectId !== prepared.projectId ||
        (['kind', 'description', 'notes'] as const).some(
          (key) => prior.values[key] !== prepared.values[key],
        )
      )
        throw new ProjectGateWorkflowError('immutable');
    }
    const body = slot.original?.body ?? JSON.stringify(prepared);
    const pending = this.run(
      environment,
      async () => {
        if (!slot.original) {
          await this.dependencies.store.flush();
          slot.editor.assertCurrent();
          slot.original = Object.freeze({
            scope: Object.freeze({ ...this.dependencies.store.scope }),
            id: slot.submissionId,
            operation: 'gate_add',
            body,
          });
          slot.view = Object.freeze({
            id: slot.original.id,
            state: 'prepared',
          });
          this.emit();
        }
        const original = slot.original;
        const retained = await this.commands.enqueue(
          original,
          slot.editor.assertCurrent,
        );
        slot.editor.assertCurrent();
        slot.view = this.view(retained);
        this.emit();
        // Enqueue atomically freezes the original, its draft binding and a
        // private metadata pointer. The old raw editor can no longer overwrite
        // that revision. Submitted fields are displayed read-only by the view.
        await this.dependencies.store.flush();
        slot.editor.assertCurrent();
        if (retained.state === 'queued' && environment.online()) {
          this.operation = {
            action: 'commit',
            original,
            admission: slot.admission,
            registration: slot.registration,
            environment,
          };
          await this.worker.drainOne();
          slot.editor.assertCurrent();
          const latest = await this.commands.get(original.id);
          slot.editor.assertCurrent();
          if (latest) slot.view = this.view(latest);
        }
        this.emit();
        slot.editor.assertCurrent();
        return slot.view!;
      },
      slot.editor.assertCurrent,
    );
    slot.submitting = pending;
    void pending.then(
      (view) => {
        if (slot.submitting === pending) slot.submitting = null;
        const original = slot.original;
        if (
          !registerForReconnect ||
          view.state !== 'queued' ||
          !original ||
          original.id !== view.id ||
          (!startedOffline && environment.online())
        )
          return;
        foregroundSubmissions(this.dependencies.store).register(
          original.id,
          async (online) => {
            if (!online()) return 'queued';
            try {
              slot.editor.assertCurrent();
              if (slot.original !== original || slot.view?.state !== 'queued')
                return 'done';
            } catch {
              return 'done';
            }
            if (slot.submitting || this.isBusy())
              return { retryAt: Date.now() + 1000 };
            const entry = await this.commands.get(original.id);
            slot.editor.assertCurrent();
            if (
              !entry ||
              !sameOriginal(entry, original) ||
              entry.state !== 'queued'
            )
              return 'done';
            if (entry.nextAttemptAt > this.dependencies.now())
              return { retryAt: entry.nextAttemptAt };
            if (!online()) return 'queued';
            const retainedFields = slot.editor.submissionFields();
            if (!retainedFields) return 'done';
            const current: ProjectGateEnvironment = {
              online,
              holdTransaction: () => environment.holdTransaction(),
            };
            const result = await this.submit(
              slot,
              retainedFields,
              current,
              false,
            );
            if (result.state !== 'queued') return 'done';
            const latest = await this.commands.get(original.id);
            slot.editor.assertCurrent();
            return latest &&
              sameOriginal(latest, original) &&
              latest.state === 'queued' &&
              latest.nextAttemptAt > this.dependencies.now()
              ? { retryAt: latest.nextAttemptAt }
              : 'queued';
          },
        );
      },
      () => {
        if (slot.submitting === pending) slot.submitting = null;
      },
    );
    return pending;
  }
  private cancel(
    slot: EditorSlot,
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateSubmissionView> {
    slot.editor.assertCurrent();
    const original = slot.original;
    if (!original) throw new ProjectGateWorkflowError('unavailable');
    return this.run(
      environment,
      async () => {
        const entry = await this.commands.cancel(
          original.id,
          slot.editor.assertCurrent,
        );
        slot.editor.assertCurrent();
        slot.view = this.view(entry);
        this.emit();
        return slot.view;
      },
      slot.editor.assertCurrent,
    );
  }
  async openDrafts(
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateDraftDirectory> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online())
          throw new ProjectGateWorkflowError('offline');
        await this.dependencies.store.flush();
        this.assertCurrent();
        const admission = await this.dependencies.loadAdmission('command');
        try {
          const directory = discoverProjectGateDrafts(
            this.dependencies.store,
            this.dependencies.parent,
            admission,
          );
          directory.assertCurrent();
          this.directory?.close();
          this.directoryAdmission?.close();
          this.directory = directory;
          this.directoryAdmission = admission;
          this.stops.add(admission.subscribeRetirement(() => this.emit()));
          this.emit();
          directory.assertCurrent();
          return directory;
        } catch (error) {
          admission.close();
          throw error;
        }
      },
      (directory) => directory.assertCurrent(),
    );
    opened.assertCurrent();
    return opened;
  }
  async openRecovery(
    environment: ProjectGateEnvironment,
  ): Promise<ProjectGateReceiptRecovery> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online())
          throw new ProjectGateWorkflowError('offline');
        const admission =
          await this.dependencies.loadAdmission('receipt-recovery');
        let registration: ProjectGateCommandGrant | undefined;
        try {
          admission.assertParent(this.dependencies.parent);
          const proof = admission.proof();
          if (
            proof.purpose !== 'receipt-recovery' ||
            proof.authority.target.projectId !==
              this.dependencies.parent.projectId
          )
            throw new ProjectGateWorkflowError('unavailable');
          registration = this.authority.admitGrant(admission);
          const captured = registration;
          const assertCurrent = () => this.assertGrant(admission, captured);
          let restart = true;
          const inspection = Symbol('gate-receipt-inspection');
          const recovery: ProjectGateReceiptRecovery = Object.freeze({
            assertCurrent,
            nextPage: () =>
              this.run(
                environment,
                async () => {
                  assertCurrent();
                  if (!restart && this.inspectionOwner !== inspection)
                    throw new ProjectGateWorkflowError('inspection-changed');
                  if (restart) this.inspectionOwner = inspection;
                  const page = await this.commands.inspectNext(restart);
                  assertCurrent();
                  restart = page.done;
                  const entries = page.entries
                    .filter(
                      (entry) =>
                        ['sending', 'unknown', 'confirmed'].includes(
                          entry.state,
                        ) &&
                        parseUniversalProjectGateBody(entry.body).projectId ===
                          this.dependencies.parent.projectId,
                    )
                    .map((entry) => this.view(entry));
                  return Object.freeze({
                    entries: Object.freeze(entries),
                    done: page.done,
                  });
                },
                assertCurrent,
              ),
            check: (id, current) =>
              this.run(
                current,
                async () => {
                  assertCurrent();
                  const entry = await this.commands.get(id);
                  assertCurrent();
                  if (
                    !entry ||
                    !['sending', 'unknown', 'confirmed'].includes(
                      entry.state,
                    ) ||
                    parseUniversalProjectGateBody(entry.body).projectId !==
                      this.dependencies.parent.projectId
                  )
                    throw new ProjectGateWorkflowError('unavailable');
                  if (entry.state !== 'confirmed') {
                    if (!current.online())
                      throw new ProjectGateWorkflowError('offline');
                    this.operation = {
                      action: 'receipt',
                      original: entry,
                      admission,
                      registration: captured,
                      environment: current,
                    };
                    await this.worker.recover(id);
                  }
                  assertCurrent();
                  const latest = await this.commands.get(id);
                  assertCurrent();
                  if (!latest)
                    throw new ProjectGateWorkflowError('unavailable');
                  for (const slot of this.editors.values())
                    if (slot.original && sameOriginal(slot.original, latest))
                      slot.view = this.view(latest);
                  this.emit();
                  return this.view(latest);
                },
                assertCurrent,
              ),
          });
          assertCurrent();
          this.recoverySlot = { admission, registration, recovery };
          this.stops.add(admission.subscribeRetirement(() => this.emit()));
          this.emit();
          assertCurrent();
          return recovery;
        } catch (error) {
          registration?.close();
          admission.close();
          throw error;
        }
      },
      (recovery) => recovery.assertCurrent(),
    );
    opened.assertCurrent();
    return opened;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopParent();
    this.stopStore();
    for (const stop of this.stops) stop();
    this.stops.clear();
    this.directory?.close();
    this.directoryAdmission?.close();
    this.directory = null;
    this.directoryAdmission = null;
    for (const slot of this.editors.values()) {
      slot.editor.draft.close();
      slot.admission.close();
      slot.original = null;
      slot.view = null;
    }
    this.editors.clear();
    this.currentDraftId = null;
    this.recoverySlot?.admission.close();
    this.recoverySlot = null;
    this.operation = null;
    this.authority.close();
    this.emit();
    this.listeners.clear();
  }
}
