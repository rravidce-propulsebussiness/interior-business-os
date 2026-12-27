import { registerQueuedSubmission } from './foreground-submissions';
import { type UniversalProjectSiteReportPurpose } from '@business-os/core/universal-project-site-report-admission';
import { parseUniversalSiteReportBody } from '@business-os/core/universal-project-site-report';
import {
  PROJECT_DAILY_REPORT_FIELDS,
  newProjectDailyReportForm,
  validateProjectDailyReportSubmission,
  type ProjectDailyReportPolicy,
} from '@business-os/core/project-daily-report';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport';
import type { ScopedProjectSiteReportAdmission } from '../auth/project-site-report-admission-transport';
import type { ProjectSiteReportRequestAuthorityResolver } from '../auth/project-site-report-v2-transport';
import {
  admitProjectSiteReportDraft,
  discoverProjectSiteReportDrafts,
  type ProjectSiteReportDraftDirectory,
} from './project-site-report-draft-admission';
import {
  type ProjectSiteReportCommandAuthority,
  type ProjectSiteReportCommandGrant,
} from './project-site-report-command-authority';
import { PROJECT_SITE_REPORT_DRAFT_MODULE } from './project-site-report-draft-data';
import { sameOriginal, type Command, type Entry } from './outbox';
import type { CanonicalTransport } from './sync-worker';
import {
  openProjectCommandRuntime,
  type ProjectCommandRuntime,
} from './project-command-runtime';
import type { WorkspaceCommandStore } from './workspace-command-types';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
  WorkspaceProjectSiteReportDraftHandle,
} from './workspace-types';

export type ProjectSiteReportSubmissionView = Readonly<{
  id: string;
  state: Entry['state'] | 'prepared';
}>;
export type ProjectSiteReportEnvironment = Readonly<{
  online(): boolean;
  holdTransaction(): () => void;
}>;
export type ProjectSiteReportEditor = Readonly<{
  projectId: string;
  draftId: string;
  draft: WorkspaceProjectSiteReportDraftHandle;
  policy: Readonly<ProjectDailyReportPolicy>;
  assertCurrent(): void;
  submission(): ProjectSiteReportSubmissionView | null;
  submissionFields(): WorkspaceData | null;
  submit(
    fields: WorkspaceData,
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportSubmissionView>;
  cancel(
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportSubmissionView>;
}>;
export type ProjectSiteReportReceiptRecovery = Readonly<{
  assertCurrent(): void;
  nextPage(): Promise<
    Readonly<{
      entries: readonly ProjectSiteReportSubmissionView[];
      done: boolean;
    }>
  >;
  check(
    id: string,
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportSubmissionView>;
}>;
type Dependencies = Readonly<{
  store: ScopedWorkspaceStore;
  parent: ProjectGateReadAdmission;
  loadAdmission(
    purpose: UniversalProjectSiteReportPurpose,
  ): Promise<ScopedProjectSiteReportAdmission>;
  createTransport(
    authorize: ProjectSiteReportRequestAuthorityResolver,
  ): CanonicalTransport;
  requestId(): string;
  now(): number;
}>;
type EditorSlot = {
  admission: ScopedProjectSiteReportAdmission;
  registration: ProjectSiteReportCommandGrant;
  editor: ProjectSiteReportEditor;
  submissionId: string;
  original: Command | null;
  view: ProjectSiteReportSubmissionView | null;
  submitting: Promise<ProjectSiteReportSubmissionView> | null;
};
type RecoverySlot = {
  admission: ScopedProjectSiteReportAdmission;
  registration: ProjectSiteReportCommandGrant;
  recovery: ProjectSiteReportReceiptRecovery;
};
type Operation = {
  action: 'commit' | 'receipt';
  original: Command;
  admission: ScopedProjectSiteReportAdmission;
  registration: ProjectSiteReportCommandGrant;
  environment: ProjectSiteReportEnvironment;
};
export class ProjectSiteReportWorkflowError extends Error {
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
        ? 'A daily-report action is already running.'
        : code === 'offline'
          ? 'Connect to request fresh project access.'
          : code === 'immutable'
            ? 'This submission already has its original values.'
            : code === 'inspection-changed'
              ? 'The saved-submission list changed. Open it again to continue.'
              : code === 'access-ended'
                ? 'Daily-report access has ended.'
                : 'This daily-report action could not finish. Retained work is unchanged.',
    );
    this.name = 'ProjectSiteReportWorkflowError';
  }
}
const owners = new WeakMap<ScopedWorkspaceStore, ProjectSiteReportWorkspace>();
export function openProjectSiteReportWorkspace(
  dependencies: Dependencies,
): ProjectSiteReportWorkspace {
  dependencies.parent.assertInstalled(dependencies.store);
  const previous = owners.get(dependencies.store);
  if (previous) {
    previous.assertParent(dependencies.parent);
    return previous;
  }
  const owner = new ProjectSiteReportWorkspace(dependencies);
  owners.set(dependencies.store, owner);
  return owner;
}

/** Exact-project coordinator using the existing encrypted workspace, command
 * registry, serialized write queue and SyncWorker. Nothing dispatches on mount. */
export class ProjectSiteReportWorkspace {
  private readonly authority: ProjectSiteReportCommandAuthority;
  private readonly commands: WorkspaceCommandStore;
  private readonly runtime: ProjectCommandRuntime;
  private stopTransport = () => {};
  private readonly editors = new Map<string, EditorSlot>();
  private readonly listeners = new Set<() => void>();
  private readonly stops = new Set<() => void>();
  private recoverySlot: RecoverySlot | null = null;
  private directory: ProjectSiteReportDraftDirectory | null = null;
  private directoryAdmission: ScopedProjectSiteReportAdmission | null = null;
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
    this.runtime = openProjectCommandRuntime(dependencies);
    this.authority = this.runtime.report;
    this.commands = this.runtime.commands;
    this.stopTransport = this.runtime.register(
      'site_report',
      dependencies.createTransport(this.authorizeRequest),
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
      throw new ProjectSiteReportWorkflowError('access-ended');
    this.assertCurrent();
  }
  private assertCurrent() {
    if (this.closed) throw new ProjectSiteReportWorkflowError('access-ended');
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
  editor(draftId: string): ProjectSiteReportEditor | null {
    this.assertCurrent();
    // The exact retired handle is needed to discard only its own failed input.
    // Every field/submission accessor still checks its lifetime independently.
    return this.editors.get(draftId)?.editor ?? null;
  }
  currentEditor(): ProjectSiteReportEditor | null {
    this.assertCurrent();
    // Same live workspace memory only. Navigation must not hide the exact
    // failed-input editor behind a flush that its own recovery UI fixes.
    return this.currentDraftId ? this.editor(this.currentDraftId) : null;
  }
  receiptRecovery(): ProjectSiteReportReceiptRecovery | null {
    this.assertCurrent();
    return this.recoverySlot?.recovery ?? null;
  }
  private assertGrant(
    admission: ScopedProjectSiteReportAdmission,
    grant: ProjectSiteReportCommandGrant,
  ) {
    this.assertCurrent();
    admission.assertParent(this.dependencies.parent);
    grant.assertCurrent();
  }
  private assertOperation(operation: Operation) {
    this.assertGrant(operation.admission, operation.registration);
    if (this.operation !== operation || !operation.environment.online())
      throw new ProjectSiteReportWorkflowError('access-ended');
  }
  private authorizeRequest: ProjectSiteReportRequestAuthorityResolver = (
    entry,
    action,
  ) => {
    const operation = this.operation;
    if (
      !operation ||
      operation.action !== action ||
      !sameOriginal(entry, operation.original)
    )
      throw new ProjectSiteReportWorkflowError('access-ended');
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
    environment: ProjectSiteReportEnvironment,
    action: () => Promise<T>,
    finalGuard?: (value: T) => void,
  ): Promise<T> {
    this.assertCurrent();
    if (this.busy) throw new ProjectSiteReportWorkflowError('busy');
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
  private view(entry: Entry): ProjectSiteReportSubmissionView {
    return Object.freeze({ id: entry.id, state: entry.state });
  }
  private nextId(other?: string) {
    const id = universalLeadIdentitySchema.parse(this.dependencies.requestId());
    if (id === other) throw new ProjectSiteReportWorkflowError('unavailable');
    return id;
  }
  async newEntry(
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportEditor> {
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
    environment: ProjectSiteReportEnvironment,
    refresh = false,
    requireNew = false,
  ): Promise<ProjectSiteReportEditor> {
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
          throw new ProjectSiteReportWorkflowError('offline');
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
        let registration: ProjectSiteReportCommandGrant | undefined;
        let draft: WorkspaceProjectSiteReportDraftHandle | undefined;
        try {
          admission.assertParent(this.dependencies.parent);
          const proof = admission.proof();
          if (
            proof.purpose !== 'command' ||
            proof.authority.target.projectId !==
              this.dependencies.parent.projectId
          )
            throw new ProjectSiteReportWorkflowError('unavailable');
          registration = this.authority.admitGrant(admission, { draftId });
          draft = admitProjectSiteReportDraft(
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
          const linkedId = await this.commands.submissionForSiteReportDraft(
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
            throw new ProjectSiteReportWorkflowError('unavailable');
          const saved = await this.dependencies.store.getDraftState(
            PROJECT_SITE_REPORT_DRAFT_MODULE,
            draftId,
          );
          assertCurrent();
          if (requireNew && (retained || saved.revision !== null))
            throw new ProjectSiteReportWorkflowError('unavailable');
          if (!saved.draft && !retained) {
            const seed = this.dependencies.store.createDraftEditor(
              PROJECT_SITE_REPORT_DRAFT_MODULE,
              draftId,
              saved.revision,
            );
            try {
              await seed.save(
                newProjectDailyReportForm(proof.authority.policy),
              );
              assertCurrent();
            } catch (error) {
              await seed.discard().catch(() => undefined);
              throw error;
            } finally {
              seed.close();
            }
          }
          const slot = {} as EditorSlot;
          const editor: ProjectSiteReportEditor = Object.freeze({
            projectId: this.dependencies.parent.projectId,
            draftId,
            draft,
            policy: Object.freeze({ ...proof.authority.policy }),
            assertCurrent,
            submission: () => {
              assertCurrent();
              return slot.view;
            },
            submissionFields: () => {
              assertCurrent();
              return slot.original
                ? Object.freeze({
                    ...parseUniversalSiteReportBody(slot.original.body).values,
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
    const slot = this.editors.get(draftId);
    if (slot?.editor === opened) this.scheduleQueued(slot, environment);
    return opened;
  }
  private scheduleQueued(
    slot: EditorSlot,
    environment: ProjectSiteReportEnvironment,
  ) {
    const original = slot.original;
    if (!original || slot.view?.state !== 'queued') return;
    registerQueuedSubmission(this.dependencies.store, original, {
      current: () => {
        slot.editor.assertCurrent();
        return slot.original === original && slot.view?.state === 'queued';
      },
      busy: () =>
        !!slot.submitting || this.isBusy() || this.runtime.isOperating(),
      now: () => this.dependencies.now(),
      getEntry: (id) => this.commands.get(id),
      deliver: async (online) => {
        const current: ProjectSiteReportEnvironment = {
          online,
          holdTransaction: () => environment.holdTransaction(),
        };
        const fields = slot.editor.submissionFields();
        return fields ? this.submit(slot, fields, current, false) : null;
      },
    });
  }

  private submit(
    slot: EditorSlot,
    fields: WorkspaceData,
    environment: ProjectSiteReportEnvironment,
    registerForReconnect = true,
  ): Promise<ProjectSiteReportSubmissionView> {
    if (slot.submitting) return slot.submitting;
    slot.editor.assertCurrent();
    const prepared = parseUniversalSiteReportBody(
      JSON.stringify({
        operation: 'site_report',
        projectId: slot.editor.projectId,
        target: { context: slot.editor.draft.metadata.reportContext },
        values: validateProjectDailyReportSubmission(
          fields,
          slot.editor.policy,
        ),
      }),
    );
    if (slot.original) {
      const prior = parseUniversalSiteReportBody(slot.original.body);
      if (
        prior.projectId !== prepared.projectId ||
        prior.target.context !== prepared.target.context ||
        PROJECT_DAILY_REPORT_FIELDS.some(
          (key) => prior.values[key] !== prepared.values[key],
        )
      )
        throw new ProjectSiteReportWorkflowError('immutable');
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
            operation: 'site_report',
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
        if (
          retained.state === 'queued' &&
          environment.online() &&
          !this.runtime.isOperating()
        ) {
          this.operation = {
            action: 'commit',
            original,
            admission: slot.admission,
            registration: slot.registration,
            environment,
          };
          const operation = this.operation;
          await this.runtime.operate('commit', original, environment, () =>
            this.assertOperation(operation),
          );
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
        if (registerForReconnect && view.state === 'queued')
          this.scheduleQueued(slot, environment);
      },
      () => {
        if (slot.submitting === pending) slot.submitting = null;
      },
    );
    return pending;
  }
  private cancel(
    slot: EditorSlot,
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportSubmissionView> {
    slot.editor.assertCurrent();
    const original = slot.original;
    if (!original) throw new ProjectSiteReportWorkflowError('unavailable');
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
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportDraftDirectory> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online())
          throw new ProjectSiteReportWorkflowError('offline');
        await this.dependencies.store.flush();
        this.assertCurrent();
        const admission = await this.dependencies.loadAdmission('command');
        try {
          const directory = discoverProjectSiteReportDrafts(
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
    environment: ProjectSiteReportEnvironment,
  ): Promise<ProjectSiteReportReceiptRecovery> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online())
          throw new ProjectSiteReportWorkflowError('offline');
        const admission =
          await this.dependencies.loadAdmission('receipt-recovery');
        let registration: ProjectSiteReportCommandGrant | undefined;
        try {
          admission.assertParent(this.dependencies.parent);
          const proof = admission.proof();
          if (
            proof.purpose !== 'receipt-recovery' ||
            proof.authority.target.projectId !==
              this.dependencies.parent.projectId
          )
            throw new ProjectSiteReportWorkflowError('unavailable');
          registration = this.authority.admitGrant(admission);
          const captured = registration;
          const assertCurrent = () => this.assertGrant(admission, captured);
          let restart = true;
          const inspection = Symbol('report-receipt-inspection');
          const recovery: ProjectSiteReportReceiptRecovery = Object.freeze({
            assertCurrent,
            nextPage: () =>
              this.run(
                environment,
                async () => {
                  assertCurrent();
                  if (!restart && this.inspectionOwner !== inspection)
                    throw new ProjectSiteReportWorkflowError(
                      'inspection-changed',
                    );
                  if (restart) this.inspectionOwner = inspection;
                  const page = await this.commands.inspectNext(
                    restart,
                    'site_report',
                  );
                  assertCurrent();
                  restart = page.done;
                  const entries = page.entries
                    .filter(
                      (entry) =>
                        ['sending', 'unknown', 'confirmed'].includes(
                          entry.state,
                        ) &&
                        parseUniversalSiteReportBody(entry.body).projectId ===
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
                    parseUniversalSiteReportBody(entry.body).projectId !==
                      this.dependencies.parent.projectId
                  )
                    throw new ProjectSiteReportWorkflowError('unavailable');
                  if (entry.state !== 'confirmed') {
                    if (!current.online())
                      throw new ProjectSiteReportWorkflowError('offline');
                    this.operation = {
                      action: 'receipt',
                      original: entry,
                      admission,
                      registration: captured,
                      environment: current,
                    };
                    const operation = this.operation;
                    await this.runtime.operate('receipt', entry, current, () =>
                      this.assertOperation(operation),
                    );
                  }
                  assertCurrent();
                  const latest = await this.commands.get(id);
                  assertCurrent();
                  if (!latest)
                    throw new ProjectSiteReportWorkflowError('unavailable');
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
      slot.registration.close();
      slot.admission.close();
      slot.original = null;
      slot.view = null;
    }
    this.editors.clear();
    this.currentDraftId = null;
    this.recoverySlot?.registration.close();
    this.recoverySlot?.admission.close();
    this.recoverySlot = null;
    this.operation = null;
    this.stopTransport();
    this.emit();
    this.listeners.clear();
  }
}
