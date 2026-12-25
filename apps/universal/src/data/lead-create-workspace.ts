import { foregroundSubmissions } from './foreground-submissions';
import type { LeadIntakeRawCapture } from '@business-os/core/lead-intake';
import {
  universalLeadCreateReceiptSchema,
  type UniversalLeadCreateCatalog,
} from '@business-os/core/universal-lead-create';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import type { ScopedLeadCreateAdmission } from '../auth/lead-create-admission-transport';
import type { LeadCreateRequestAuthorityResolver } from '../auth/lead-create-transport';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport';
import {
  admitLeadCreateDraft,
  discoverLeadCreateDrafts,
  type LeadCreateDraftDirectory,
} from './lead-create-draft-admission';
import {
  type LeadCreateCommandAuthority,
  type LeadCreateCommandGrant,
} from './lead-create-command-authority';
import { LEAD_CREATE_DRAFT_MODULE } from './lead-create-draft-data';
import {
  openLeadCommandRuntime,
  type LeadCommandRuntime,
} from './lead-command-runtime';
import { sameOriginal, type Command, type Entry } from './outbox';
import type { CanonicalTransport } from './sync-worker';
import {
  WorkspaceCommandValidationError,
  type WorkspaceCommandStore,
  type WorkspaceLeadCreateReceiptDirectory,
} from './workspace-command-types';
import type {
  ScopedWorkspaceStore,
  WorkspaceLeadCreateDraftHandle,
} from './workspace-types';

export type LeadCreateEnvironment = Readonly<{
  online(): boolean;
  holdTransaction(): () => void;
}>;
export type LeadCreateSubmissionView = Readonly<{
  id: string;
  draftId: string;
  state: Entry['state'] | 'prepared';
  leadId?: string;
  leadNumber?: string;
}>;
export type LeadCreateEditor = Readonly<{
  draftId: string;
  draft: WorkspaceLeadCreateDraftHandle;
  assertCurrent(): void;
  catalog(): UniversalLeadCreateCatalog;
  submission(): LeadCreateSubmissionView | null;
  submit(environment: LeadCreateEnvironment): Promise<LeadCreateSubmissionView>;
  cancel(environment: LeadCreateEnvironment): Promise<LeadCreateSubmissionView>;
}>;
export type LeadCreateReceiptRecovery = Readonly<{
  assertCurrent(): void;
  currentResult(
    draftId: string,
    submissionId: string,
  ): LeadCreateSubmissionView | null;
  nextPage: WorkspaceLeadCreateReceiptDirectory['nextPage'];
  check(
    draftId: string,
    submissionId: string,
    environment: LeadCreateEnvironment,
  ): Promise<LeadCreateSubmissionView>;
}>;
type GuardedReceiptResult = Readonly<{
  view: LeadCreateSubmissionView;
  assertCurrent(): void;
}>;
type Dependencies = Readonly<{
  store: ScopedWorkspaceStore;
  parent: LeadReadV2Admission;
  loadAdmission(
    draftId: string,
    purpose: 'command' | 'receipt-recovery',
  ): Promise<ScopedLeadCreateAdmission>;
  loadDirectory(
    purpose: 'draft-directory' | 'receipt-directory',
  ): Promise<ScopedLeadCreateAdmission>;
  createTransport(
    authorize: LeadCreateRequestAuthorityResolver,
  ): CanonicalTransport;
  requestId(): string;
  now(): number;
}>;
type EditorSlot = {
  admission: ScopedLeadCreateAdmission;
  registration: LeadCreateCommandGrant;
  editor: LeadCreateEditor;
  submissionId: string;
  expectedRevision: number | null;
  original: Command | null;
  view: LeadCreateSubmissionView | null;
  submitting: Promise<LeadCreateSubmissionView> | null;
};
type Operation = {
  action: 'commit' | 'receipt';
  original: Command;
  admission: ScopedLeadCreateAdmission;
  registration: LeadCreateCommandGrant;
  environment: LeadCreateEnvironment;
};
export class LeadCreateWorkflowError extends Error {
  constructor(
    public readonly code: 'busy' | 'access-ended' | 'offline' | 'unavailable',
  ) {
    super(
      code === 'busy'
        ? 'A lead action is already running.'
        : code === 'offline'
          ? 'Connect to request fresh lead access.'
          : code === 'access-ended'
            ? 'New-lead access has ended.'
            : 'This lead action could not finish. Saved drafts and submissions are preserved.',
    );
    this.name = 'LeadCreateWorkflowError';
  }
}

/** Only empty raw input and choices from the fresh complete catalog. */
export function emptyLeadCreateDraft(
  catalog?: UniversalLeadCreateCatalog,
): LeadIntakeRawCapture {
  return {
    name: '',
    phone: '',
    email: '',
    location: '',
    pincode: '',
    notes: '',
    service: catalog?.services[0]?.service ?? '',
    sourceId: catalog?.sources[0]?.id ?? '',
    stageId: catalog?.stages[0]?.id ?? '',
    construction: {
      projectType: '',
      plotArea: '',
      floors: '',
      builtUpArea: '',
      budget: '',
      timeline: '',
    },
    interior: {
      propertyType: '',
      bhk: '',
      scope: '',
      selectedWork: [],
      style: '',
      budget: '',
      timeline: '',
    },
    customAnswers: {},
  };
}
const owners = new WeakMap<ScopedWorkspaceStore, LeadCreateWorkspace>();
export function openLeadCreateWorkspace(dependencies: Dependencies) {
  dependencies.parent.assertInstalled(dependencies.store);
  const previous = owners.get(dependencies.store);
  if (previous) {
    previous.assertParent(dependencies.parent);
    return previous;
  }
  const owner = new LeadCreateWorkspace(dependencies);
  owners.set(dependencies.store, owner);
  return owner;
}

/** Explicit user actions only. Both lead families share the installed command
 * registry, serialized persistence and worker. No draft lookup or send on mount. */
export class LeadCreateWorkspace {
  private readonly runtime: LeadCommandRuntime;
  private readonly authority: LeadCreateCommandAuthority;
  private readonly commands: WorkspaceCommandStore;
  private readonly editors = new Map<string, EditorSlot>();
  private readonly recoveryGrants = new Map<
    string,
    {
      admission: ScopedLeadCreateAdmission;
      registration: LeadCreateCommandGrant;
    }
  >();
  private readonly listeners = new Set<() => void>();
  private readonly stops = new Set<() => void>();
  private directory: {
    value: LeadCreateDraftDirectory;
    admission: ScopedLeadCreateAdmission;
  } | null = null;
  private recovery: {
    value: LeadCreateReceiptRecovery;
    directory: WorkspaceLeadCreateReceiptDirectory;
    admission: ScopedLeadCreateAdmission;
    registration: LeadCreateCommandGrant;
  } | null = null;
  private currentDraftId: string | null = null;
  private closed = false;
  private busy = false;
  private operation: Operation | null = null;
  private stopTransport = () => {};
  private stopParent = () => {};
  private stopStore = () => {};
  constructor(private readonly dependencies: Dependencies) {
    this.runtime = openLeadCommandRuntime(dependencies);
    this.authority = this.runtime.create;
    this.commands = this.runtime.commands;
    try {
      this.stopTransport = this.runtime.register(
        'lead_create',
        dependencies.createTransport(this.authorizeRequest),
      );
      const stopParent = dependencies.parent.subscribeRetirement(() =>
        this.close(),
      );
      if (this.closed) stopParent();
      else this.stopParent = stopParent;
      this.assertCurrent();
      const stopStore = dependencies.store.subscribe(() => {
        try {
          this.assertCurrent();
          this.emit();
        } catch {
          this.close();
        }
      });
      if (this.closed) stopStore();
      else this.stopStore = stopStore;
      this.assertCurrent();
    } catch (error) {
      this.close();
      throw error;
    }
  }
  assertParent(parent: LeadReadV2Admission) {
    if (parent !== this.dependencies.parent)
      throw new LeadCreateWorkflowError('access-ended');
    this.assertCurrent();
  }
  private assertCurrent() {
    if (this.closed) throw new LeadCreateWorkflowError('access-ended');
    this.dependencies.parent.assertInstalled(this.dependencies.store);
    this.authority.assertCurrent();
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
  currentEditor() {
    this.assertCurrent();
    // A retired exact handle keeps failed-input recovery reachable on remount.
    // All accessors independently require current authority.
    return this.currentDraftId
      ? (this.editors.get(this.currentDraftId)?.editor ?? null)
      : null;
  }
  private assertGrant(
    admission: ScopedLeadCreateAdmission,
    registration: LeadCreateCommandGrant,
  ) {
    this.assertCurrent();
    admission.assertParent(this.dependencies.parent);
    registration.assertCurrent();
  }
  private assertOperation(operation: Operation) {
    this.assertGrant(operation.admission, operation.registration);
    if (this.operation !== operation || !operation.environment.online())
      throw new LeadCreateWorkflowError('access-ended');
  }
  private authorizeRequest: LeadCreateRequestAuthorityResolver = (
    entry,
    action,
  ) => {
    const operation = this.operation;
    if (
      !operation ||
      operation.action !== action ||
      !sameOriginal(entry, operation.original)
    )
      throw new LeadCreateWorkflowError('access-ended');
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
    environment: LeadCreateEnvironment,
    action: () => Promise<T>,
    finalGuard?: (value: T) => void,
  ): Promise<T> {
    this.assertCurrent();
    if (this.busy) throw new LeadCreateWorkflowError('busy');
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
  private view(entry: Entry, draftId: string): LeadCreateSubmissionView {
    if (entry.operation !== 'lead_create')
      throw new LeadCreateWorkflowError('unavailable');
    const receipt =
      entry.state === 'confirmed'
        ? universalLeadCreateReceiptSchema.parse(JSON.parse(entry.receipt!))
        : null;
    if (
      receipt &&
      (receipt.submissionId !== entry.id || receipt.draftId !== draftId)
    )
      throw new LeadCreateWorkflowError('unavailable');
    return Object.freeze({
      id: entry.id,
      draftId,
      state: entry.state,
      ...(receipt
        ? { leadId: receipt.leadId, leadNumber: receipt.leadNumber }
        : {}),
    });
  }
  private nextId(other?: string) {
    const id = universalLeadIdentitySchema.parse(this.dependencies.requestId());
    if (id === other) throw new LeadCreateWorkflowError('unavailable');
    return id;
  }
  async newEntry(
    environment: LeadCreateEnvironment,
  ): Promise<LeadCreateEditor> {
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
    environment: LeadCreateEnvironment,
    refresh = false,
    requireNew = false,
  ): Promise<LeadCreateEditor> {
    universalLeadIdentitySchema.parse(draftId);
    const previous = this.editors.get(draftId);
    if (previous && !refresh && !requireNew) {
      previous.editor.assertCurrent();
      this.currentDraftId = draftId;
      return previous.editor;
    }
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online()) throw new LeadCreateWorkflowError('offline');
        await this.dependencies.store.flush();
        this.assertCurrent();
        const recovery = this.recoveryGrants.get(draftId);
        recovery?.registration.close();
        recovery?.admission.close();
        this.recoveryGrants.delete(draftId);
        const admission = await this.dependencies.loadAdmission(
          draftId,
          'command',
        );
        let registration: LeadCreateCommandGrant | undefined;
        let draft: WorkspaceLeadCreateDraftHandle | undefined;
        try {
          admission.assertParent(this.dependencies.parent);
          const proof = admission.proof();
          if (
            proof.purpose !== 'command' ||
            proof.authority.target.draftId !== draftId
          )
            throw new LeadCreateWorkflowError('unavailable');
          registration = this.authority.admitGrant(admission, { draftId });
          draft = admitLeadCreateDraft(
            this.dependencies.store,
            this.dependencies.parent,
            admission,
          );
          const lookup = registration;
          const lookupGuard = () => {
            this.assertGrant(admission, lookup);
            draft!.assertCurrent();
          };
          const linkedId = await this.commands.submissionForCreateDraft(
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
            throw new LeadCreateWorkflowError('unavailable');
          const saved = await this.dependencies.store.getDraftState(
            LEAD_CREATE_DRAFT_MODULE,
            draftId,
          );
          assertCurrent();
          if (requireNew && (retained || saved.revision !== null))
            throw new LeadCreateWorkflowError('unavailable');
          if (!saved.draft && !retained) {
            const seed = this.dependencies.store.createDraftEditor(
              LEAD_CREATE_DRAFT_MODULE,
              draftId,
              saved.revision,
            );
            try {
              await seed.save(emptyLeadCreateDraft(proof.catalog));
              assertCurrent();
            } catch (error) {
              await seed.discard().catch(() => undefined);
              throw error;
            } finally {
              seed.close();
            }
          }
          const slot = {} as EditorSlot;
          const editor: LeadCreateEditor = Object.freeze({
            draftId,
            draft,
            assertCurrent,
            catalog: () => {
              assertCurrent();
              return JSON.parse(
                JSON.stringify(proof.catalog),
              ) as UniversalLeadCreateCatalog;
            },
            submission: () => {
              assertCurrent();
              return slot.view;
            },
            submit: (current: LeadCreateEnvironment) =>
              this.submit(slot, current),
            cancel: (current: LeadCreateEnvironment) =>
              this.cancel(slot, current),
          });
          Object.assign(slot, {
            admission,
            registration,
            editor,
            submissionId,
            expectedRevision: null,
            original: retained ? this.original(retained) : null,
            view: retained ? this.view(retained, draftId) : null,
            submitting: null,
          });
          assertCurrent();
          previous?.registration.close();
          previous?.admission.close();
          previous?.editor.draft.close();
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
  private original(entry: Entry): Command {
    return Object.freeze({
      scope: Object.freeze({ ...entry.scope }),
      id: entry.id,
      operation: entry.operation,
      body: entry.body,
    });
  }
  private submit(
    slot: EditorSlot,
    environment: LeadCreateEnvironment,
    registerForReconnect = true,
  ): Promise<LeadCreateSubmissionView> {
    if (slot.submitting) return slot.submitting;
    slot.editor.assertCurrent();
    const startedOffline = !environment.online();
    const pending = this.run(
      environment,
      async () => {
        let retained: Entry | null;
        if (!slot.original) {
          if (slot.expectedRevision === null) {
            await this.dependencies.store.flush();
            slot.editor.assertCurrent();
            const saved = await this.dependencies.store.getDraftState(
              LEAD_CREATE_DRAFT_MODULE,
              slot.editor.draftId,
            );
            slot.editor.assertCurrent();
            if (!saved.draft || saved.revision === null)
              throw new LeadCreateWorkflowError('unavailable');
            slot.expectedRevision = saved.revision;
            slot.view = Object.freeze({
              id: slot.submissionId,
              draftId: slot.editor.draftId,
              state: 'prepared',
            });
            this.emit();
          }
          try {
            // Retry the same failed SQL identity before flush. The store requires
            // the exact raw revision, maps once in its serialized write operation,
            // then atomically asserts that complete image with the command write.
            retained = await this.commands.enqueueLeadCreate(
              {
                draftId: slot.editor.draftId,
                submissionId: slot.submissionId,
                expectedRevision: slot.expectedRevision,
              },
              slot.editor.assertCurrent,
            );
          } catch (error) {
            if (error instanceof WorkspaceCommandValidationError) {
              slot.expectedRevision = null;
              slot.view = null;
              this.emit();
            }
            throw error;
          }
          slot.editor.assertCurrent();
          slot.original = this.original(retained);
        } else {
          retained = await this.commands.get(slot.original.id);
          slot.editor.assertCurrent();
          if (!retained || !sameOriginal(retained, slot.original))
            throw new LeadCreateWorkflowError('unavailable');
        }
        const original = slot.original;
        slot.view = this.view(retained, slot.editor.draftId);
        this.emit();
        await this.dependencies.store.flush();
        slot.editor.assertCurrent();
        if (retained.state === 'queued' && environment.online()) {
          const operation: Operation = {
            action: 'commit',
            original,
            admission: slot.admission,
            registration: slot.registration,
            environment,
          };
          this.operation = operation;
          await this.runtime.operate('commit', original, environment, () =>
            this.assertOperation(operation),
          );
          slot.editor.assertCurrent();
          const latest = await this.commands.get(original.id);
          slot.editor.assertCurrent();
          if (!latest) throw new LeadCreateWorkflowError('unavailable');
          slot.view = this.view(latest, slot.editor.draftId);
        }
        this.emit();
        slot.editor.assertCurrent();
        return slot.view;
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
            const current: LeadCreateEnvironment = {
              online,
              holdTransaction: () => environment.holdTransaction(),
            };
            const result = await this.submit(slot, current, false);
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
    environment: LeadCreateEnvironment,
  ): Promise<LeadCreateSubmissionView> {
    slot.editor.assertCurrent();
    const original = slot.original;
    if (!original) throw new LeadCreateWorkflowError('unavailable');
    return this.run(
      environment,
      async () => {
        const entry = await this.commands.cancel(
          original.id,
          slot.editor.assertCurrent,
        );
        slot.editor.assertCurrent();
        slot.view = this.view(entry, slot.editor.draftId);
        this.emit();
        return slot.view;
      },
      slot.editor.assertCurrent,
    );
  }
  async openDrafts(
    environment: LeadCreateEnvironment,
  ): Promise<LeadCreateDraftDirectory> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online()) throw new LeadCreateWorkflowError('offline');
        await this.dependencies.store.flush();
        this.assertCurrent();
        const admission =
          await this.dependencies.loadDirectory('draft-directory');
        try {
          const value = discoverLeadCreateDrafts(
            this.dependencies.store,
            this.dependencies.parent,
            admission,
          );
          value.assertCurrent();
          this.directory?.value.close();
          this.directory?.admission.close();
          this.directory = { value, admission };
          this.stops.add(admission.subscribeRetirement(() => this.emit()));
          this.emit();
          value.assertCurrent();
          return value;
        } catch (error) {
          admission.close();
          throw error;
        }
      },
      (value) => value.assertCurrent(),
    );
    opened.assertCurrent();
    return opened;
  }
  async openRecovery(
    environment: LeadCreateEnvironment,
  ): Promise<LeadCreateReceiptRecovery> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online()) throw new LeadCreateWorkflowError('offline');
        const admission =
          await this.dependencies.loadDirectory('receipt-directory');
        let registration: LeadCreateCommandGrant | undefined;
        let directory: WorkspaceLeadCreateReceiptDirectory | undefined;
        try {
          registration = this.authority.admitGrant(admission);
          directory = this.commands.discoverLeadCreateReceipts();
          const captured = { registration, directory };
          const assertCurrent = () => {
            this.assertGrant(admission, captured.registration);
            captured.directory.assertCurrent();
          };
          const results = new Map<string, GuardedReceiptResult>();
          const value: LeadCreateReceiptRecovery = Object.freeze({
            assertCurrent,
            currentResult: (draftId: string, submissionId: string) => {
              assertCurrent();
              const observed = results.get(submissionId);
              if (!observed) return null;
              if (observed.view.draftId !== draftId)
                throw new LeadCreateWorkflowError('unavailable');
              observed.assertCurrent();
              return observed.view;
            },
            nextPage: async () => {
              const page = await this.run(
                environment,
                async () => {
                  assertCurrent();
                  const result = await captured.directory.nextPage();
                  assertCurrent();
                  return result;
                },
                assertCurrent,
              );
              assertCurrent();
              return page;
            },
            check: async (
              draftId: string,
              submissionId: string,
              current: LeadCreateEnvironment,
            ) => {
              const result = await this.checkReceipt(
                draftId,
                submissionId,
                current,
                assertCurrent,
              );
              assertCurrent();
              result.assertCurrent();
              results.set(submissionId, result);
              this.emit();
              result.assertCurrent();
              return result.view;
            },
          });
          assertCurrent();
          this.recovery?.directory.close();
          this.recovery?.registration.close();
          this.recovery?.admission.close();
          this.recovery = { value, directory, admission, registration };
          this.stops.add(admission.subscribeRetirement(() => this.emit()));
          this.emit();
          assertCurrent();
          return value;
        } catch (error) {
          directory?.close();
          registration?.close();
          admission.close();
          throw error;
        }
      },
      (value) => value.assertCurrent(),
    );
    opened.assertCurrent();
    return opened;
  }
  private async checkReceipt(
    draftId: string,
    submissionId: string,
    environment: LeadCreateEnvironment,
    directoryGuard: () => void,
  ): Promise<GuardedReceiptResult> {
    universalLeadIdentitySchema.parse(draftId);
    universalLeadIdentitySchema.parse(submissionId);
    let exactGuard = directoryGuard;
    const result = await this.run(
      environment,
      async () => {
        directoryGuard();
        if (!environment.online()) throw new LeadCreateWorkflowError('offline');
        const admission = await this.dependencies.loadAdmission(
          draftId,
          'receipt-recovery',
        );
        let registration: LeadCreateCommandGrant | undefined;
        try {
          const proof = admission.proof();
          if (
            proof.purpose !== 'receipt-recovery' ||
            proof.authority.target.draftId !== draftId
          )
            throw new LeadCreateWorkflowError('unavailable');
          registration = this.authority.admitGrant(admission);
          const captured = registration;
          exactGuard = () => {
            directoryGuard();
            this.assertGrant(admission, captured);
          };
          const entry = await this.commands.get(submissionId);
          exactGuard();
          if (
            !entry ||
            entry.operation !== 'lead_create' ||
            !['sending', 'unknown', 'confirmed'].includes(entry.state)
          )
            throw new LeadCreateWorkflowError('unavailable');
          // Another still-current capture can also authorize commands.get().
          // Bind this selected pair before any receipt request or local display.
          const delivery = this.authority.captureDelivery(entry, 'receipt');
          delivery.assertCurrent();
          if (delivery.origin.draftId !== draftId)
            throw new LeadCreateWorkflowError('unavailable');
          if (entry.state !== 'confirmed') {
            const operation: Operation = {
              action: 'receipt',
              original: entry,
              admission,
              registration,
              environment,
            };
            this.operation = operation;
            await this.runtime.operate('receipt', entry, environment, () => {
              exactGuard();
              this.assertOperation(operation);
            });
          }
          exactGuard();
          const latest = await this.commands.get(submissionId);
          exactGuard();
          if (!latest) throw new LeadCreateWorkflowError('unavailable');
          const view = this.view(latest, draftId);
          const previous = this.recoveryGrants.get(draftId);
          previous?.registration.close();
          previous?.admission.close();
          this.recoveryGrants.set(draftId, { admission, registration });
          for (const slot of this.editors.values())
            if (slot.original && sameOriginal(slot.original, latest))
              slot.view = view;
          this.stops.add(admission.subscribeRetirement(() => this.emit()));
          this.emit();
          exactGuard();
          return view;
        } catch (error) {
          registration?.close();
          admission.close();
          throw error;
        }
      },
      () => exactGuard(),
    );
    exactGuard();
    return Object.freeze({ view: result, assertCurrent: exactGuard });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.stopParent();
    this.stopStore();
    this.stopTransport();
    for (const stop of this.stops) stop();
    this.stops.clear();
    for (const slot of this.editors.values()) {
      slot.editor.draft.close();
      slot.registration.close();
      slot.admission.close();
    }
    for (const slot of this.recoveryGrants.values()) {
      slot.registration.close();
      slot.admission.close();
    }
    this.directory?.value.close();
    this.directory?.admission.close();
    this.recovery?.directory.close();
    this.recovery?.registration.close();
    this.recovery?.admission.close();
    this.emit();
    this.listeners.clear();
  }
}
