import { foregroundSubmissions } from './foreground-submissions';
import {
  parseUniversalLeadEditBody,
  universalLeadEditBodySchema,
  universalLeadEditOriginalSchema,
} from '@business-os/core/universal-lead-edit';
import type { UniversalLeadEditAdmissionPurpose } from '@business-os/core/universal-lead-edit-admission';
import type { ScopedLeadEditAdmission } from '../auth/lead-edit-admission-transport';
import {
  type LeadEditCommandAuthority,
  type LeadEditCommandGrant,
} from '../auth/lead-edit-command-authority';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport';
import type { LeadEditRequestAuthorityResolver } from '../auth/lead-edit-transport';
import { admitLeadDraft } from './lead-draft-admission';
import { sameOriginal, type Command, type Entry } from './outbox';
import type { CanonicalTransport } from './sync-worker';
import {
  openLeadCommandRuntime,
  type LeadCommandRuntime,
} from './lead-command-runtime';
import type { WorkspaceCommandStore } from './workspace-command-types';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
  WorkspaceDraftAdmissionHandle,
} from './workspace-types';

export type LeadSubmissionView = Readonly<{
  id: string;
  state: Entry['state'] | 'prepared';
}>;
export type LeadEditEnvironment = Readonly<{
  online(): boolean;
  holdTransaction(): () => void;
}>;
export type LeadEditor = Readonly<{
  leadId: string;
  draft: WorkspaceDraftAdmissionHandle;
  assertCurrent(): void;
  submission(): LeadSubmissionView | null;
  submissionFields(): WorkspaceData | null;
  submit(
    fields: WorkspaceData,
    environment: LeadEditEnvironment,
  ): Promise<LeadSubmissionView>;
  cancel(environment: LeadEditEnvironment): Promise<LeadSubmissionView>;
}>;
export type LeadReceiptRecovery = Readonly<{
  leadId: string;
  assertCurrent(): void;
  nextPage(): Promise<
    Readonly<{ entries: readonly LeadSubmissionView[]; done: boolean }>
  >;
  check(
    id: string,
    environment: LeadEditEnvironment,
  ): Promise<LeadSubmissionView>;
}>;
type Dependencies = Readonly<{
  store: ScopedWorkspaceStore;
  parent: LeadReadV2Admission;
  loadAdmission(
    leadId: string,
    purpose: UniversalLeadEditAdmissionPurpose,
  ): Promise<ScopedLeadEditAdmission>;
  createTransport(
    authorize: LeadEditRequestAuthorityResolver,
  ): CanonicalTransport;
  requestId(): string;
  now(): number;
}>;
type EditorSlot = {
  edit: ScopedLeadEditAdmission;
  registration: LeadEditCommandGrant;
  editor: LeadEditor;
  original: Command | null;
  view: LeadSubmissionView | null;
  submitting: Promise<LeadSubmissionView> | null;
};
type RecoverySlot = {
  edit: ScopedLeadEditAdmission;
  registration: LeadEditCommandGrant;
  recovery: LeadReceiptRecovery;
};
type Operation = {
  action: 'commit' | 'receipt';
  original: Command;
  edit: ScopedLeadEditAdmission;
  registration: LeadEditCommandGrant;
  environment: LeadEditEnvironment;
};

export class LeadEditWorkflowError extends Error {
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
        ? 'A lead operation is already running.'
        : code === 'offline'
          ? 'Connect to request fresh lead access.'
          : code === 'immutable'
            ? 'This submission already has its original values.'
            : code === 'inspection-changed'
              ? 'This saved-submission list changed. Choose Check previous submissions to start a fresh list.'
              : code === 'access-ended'
                ? 'Lead editing access has ended.'
                : 'This lead operation could not be completed. Retained work is unchanged.',
    );
    this.name = 'LeadEditWorkflowError';
  }
}

const owners = new WeakMap<ScopedWorkspaceStore, LeadEditWorkspace>();

/** One coordinator for this installed workspace. Every durable write goes
 * through its existing persistence and drain barrier; the existing SyncWorker
 * owns the claim/send/receipt state machine. There is no polling or replay. */
export function openLeadEditWorkspace(
  dependencies: Dependencies,
): LeadEditWorkspace {
  dependencies.parent.assertInstalled(dependencies.store);
  const previous = owners.get(dependencies.store);
  if (previous) {
    previous.assertParent(dependencies.parent);
    return previous;
  }
  const owner = new LeadEditWorkspace(dependencies);
  owners.set(dependencies.store, owner);
  return owner;
}

export class LeadEditWorkspace {
  private readonly authority: LeadEditCommandAuthority;
  private readonly commands: WorkspaceCommandStore;
  private readonly runtime: LeadCommandRuntime;
  private stopTransport = () => {};
  private readonly editors = new Map<string, EditorSlot>();
  private readonly recoveries = new Map<string, RecoverySlot>();
  private readonly listeners = new Set<() => void>();
  private readonly stops = new Set<() => void>();
  private busy = false;
  private closed = false;
  private operation: Operation | null = null;
  private inspectionOwner: symbol | null = null;
  private stopParent = () => {};
  private stopStore = () => {};

  constructor(private readonly dependencies: Dependencies) {
    const { store, parent } = dependencies;
    parent.assertInstalled(store);
    this.runtime = openLeadCommandRuntime(dependencies);
    this.authority = this.runtime.edit;
    this.commands = this.runtime.commands;
    this.stopTransport = this.runtime.register(
      'lead_edit',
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

  assertParent(parent: LeadReadV2Admission) {
    if (parent !== this.dependencies.parent)
      throw new LeadEditWorkflowError('access-ended');
    this.assertCurrent();
  }
  private assertCurrent() {
    if (this.closed) throw new LeadEditWorkflowError('access-ended');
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
        /* observers cannot alter a transaction */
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
  editor(leadId: string): LeadEditor | null {
    this.assertCurrent();
    // Returning the exact expired handle lets its UI discard only its own
    // failed unsaved memory. Fields and submission views still assert access.
    return this.editors.get(leadId)?.editor ?? null;
  }
  receiptRecovery(leadId: string): LeadReceiptRecovery | null {
    this.assertCurrent();
    return this.recoveries.get(leadId)?.recovery ?? null;
  }
  private assertGrant(
    edit: ScopedLeadEditAdmission,
    registration: LeadEditCommandGrant,
  ) {
    this.assertCurrent();
    edit.assertParent(this.dependencies.parent);
    registration.assertCurrent();
  }
  private assertOperation(operation: Operation) {
    this.assertGrant(operation.edit, operation.registration);
    if (this.operation !== operation || !operation.environment.online())
      throw new LeadEditWorkflowError('access-ended');
  }
  private authorizeRequest: LeadEditRequestAuthorityResolver = (
    entry,
    action,
  ) => {
    const operation = this.operation;
    if (
      !operation ||
      operation.action !== action ||
      !sameOriginal(entry, operation.original)
    )
      throw new LeadEditWorkflowError('access-ended');
    this.assertOperation(operation);
    return Object.freeze({
      assertCurrent: () => this.assertOperation(operation),
      subscribeRetirement: (listener: () => void) =>
        operation.edit.subscribeRetirement(listener),
    });
  };
  private async run<T>(
    environment: LeadEditEnvironment,
    action: () => Promise<T>,
    finalGuard?: (value: T) => void,
  ): Promise<T> {
    this.assertCurrent();
    if (this.busy) throw new LeadEditWorkflowError('busy');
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
    // Releasing a hold or notifying a view can synchronously retire access.
    // A completed durable receipt is preserved, but no stale result escapes.
    this.assertCurrent();
    finalGuard?.(result);
    return result;
  }
  private view(entry: Entry): LeadSubmissionView {
    return Object.freeze({ id: entry.id, state: entry.state });
  }

  async openEditor(
    leadId: string,
    environment: LeadEditEnvironment,
    refresh = false,
  ): Promise<LeadEditor> {
    const previous = this.editors.get(leadId);
    if (previous && !refresh) {
      previous.editor.assertCurrent();
      return previous.editor;
    }
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online()) throw new LeadEditWorkflowError('offline');
        // A fresh grant cannot silently discard a previous editor's failed input.
        await this.dependencies.store.flush();
        this.assertCurrent();
        // Historical receipt access must not participate in current-origin
        // command discovery. It can be requested again explicitly afterward.
        const recovery = this.recoveries.get(leadId);
        recovery?.registration.close();
        recovery?.edit.close();
        this.recoveries.delete(leadId);
        const edit = await this.dependencies.loadAdmission(leadId, 'command');
        let registration: LeadEditCommandGrant | undefined;
        let draft: WorkspaceDraftAdmissionHandle | undefined;
        try {
          edit.assertParent(this.dependencies.parent);
          const proof = edit.proof();
          if (proof.purpose !== 'command' || proof.baseline.leadId !== leadId)
            throw new LeadEditWorkflowError('unavailable');
          registration = this.authority.admitGrant(edit);
          draft = admitLeadDraft(
            this.dependencies.store,
            this.dependencies.parent,
            edit,
          );
          const captured = { edit, registration, draft };
          const assertCurrent = () => {
            this.assertGrant(captured.edit, captured.registration);
            captured.draft.assertCurrent();
          };
          assertCurrent();
          // A confirmed draft can begin again only from this fresh grant's
          // baseline, after the retained receipt and exact draft link agree.
          await this.commands.beginDraftAfterConfirmation(
            leadId,
            assertCurrent,
          );
          assertCurrent();
          let retained: Entry | null = null;
          let restart = true;
          this.inspectionOwner = Symbol('lead-editor-inspection');
          for (;;) {
            const page = await this.commands.inspectNext(restart);
            restart = false;
            assertCurrent();
            for (const entry of page.entries) {
              if (
                entry.operation !== 'lead_edit' ||
                parseUniversalLeadEditBody(entry.body).leadId !== leadId ||
                !['queued', 'sending', 'unknown', 'confirmed'].includes(
                  entry.state,
                )
              )
                continue;
              // A cancelled command is an abandoned intent; attempted or still
              // queued originals must survive remounts and process reopening.
              if (retained && retained.id !== entry.id)
                throw new LeadEditWorkflowError('unavailable');
              retained = entry;
            }
            if (page.done) break;
          }
          assertCurrent();
          const saved = await this.dependencies.store.getDraftState(
            'leads',
            leadId,
          );
          assertCurrent();
          if (!saved.draft) {
            // Seed only from the fresh four-field baseline. Never merge a generic
            // record projection or reset an inaccessible older draft's revision.
            const seed = this.dependencies.store.createDraftEditor(
              'leads',
              leadId,
              saved.revision,
            );
            try {
              await seed.save({ ...proof.baseline.fields });
              assertCurrent();
            } catch (error) {
              // No user input entered this seed editor. Clear only its failure
              // identity; an older encrypted draft remains untouched.
              await seed.discard().catch(() => undefined);
              throw error;
            } finally {
              seed.close();
            }
          }
          const slot = {} as EditorSlot;
          const editor: LeadEditor = Object.freeze({
            leadId,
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
                    ...parseUniversalLeadEditBody(slot.original.body).fields,
                  })
                : null;
            },
            submit: (fields: WorkspaceData, current: LeadEditEnvironment) =>
              this.submit(slot, fields, current),
            cancel: (current: LeadEditEnvironment) =>
              this.cancel(slot, current),
          });
          Object.assign(slot, {
            edit,
            registration,
            editor,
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
          this.editors.set(leadId, slot);
          this.stops.add(edit.subscribeRetirement(() => this.emit()));
          this.emit();
          assertCurrent();
          return editor;
        } catch (error) {
          draft?.close();
          registration?.close();
          edit.close();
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
    environment: LeadEditEnvironment,
    registerForReconnect = true,
  ): Promise<LeadSubmissionView> {
    if (slot.submitting) return slot.submitting;
    slot.editor.assertCurrent();
    const startedOffline = !environment.online();
    const proof = slot.edit.proof();
    if (proof.purpose !== 'command')
      throw new LeadEditWorkflowError('access-ended');
    const prepared = universalLeadEditBodySchema.parse({
      leadId: slot.editor.leadId,
      baseVersion: proof.baseline.baseVersion,
      fields,
    });
    if (slot.original) {
      const retained = parseUniversalLeadEditBody(slot.original.body);
      if (
        retained.leadId !== prepared.leadId ||
        retained.baseVersion !== prepared.baseVersion ||
        (['name', 'phone', 'location', 'notes'] as const).some(
          (key) => retained.fields[key] !== prepared.fields[key],
        )
      )
        throw new LeadEditWorkflowError('immutable');
    }
    // Existing originals may contain intentional JSON whitespace/key order.
    // Compare the four input values, but always send the original text itself.
    const body = slot.original?.body ?? JSON.stringify(prepared);
    const pending = this.run(
      environment,
      async () => {
        if (!slot.original) {
          await this.dependencies.store.flush();
          slot.editor.assertCurrent();
          const original = universalLeadEditOriginalSchema.parse({
            scope: this.dependencies.store.scope,
            id: this.dependencies.requestId(),
            operation: 'lead_edit',
            body,
          });
          slot.original = Object.freeze({
            ...original,
            scope: Object.freeze({ ...original.scope }),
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
        // A failed enqueue is retried with its exact retained original before
        // flush, allowing only its own command failure identity to clear. No
        // server dispatch occurs while any other accepted local write failed.
        await this.dependencies.store.flush();
        slot.editor.assertCurrent();
        // Repeated taps reuse the same original. An attempted command is never
        // re-dispatched; an uncertain result requires the explicit receipt path.
        if (retained.state === 'queued' && environment.online()) {
          this.operation = {
            action: 'commit',
            original,
            edit: slot.edit,
            registration: slot.registration,
            environment,
          };
          const currentOperation = this.operation;
          await this.runtime.operate('commit', original, environment, () =>
            this.assertOperation(currentOperation),
          );
          slot.editor.assertCurrent();
          const latest = await this.commands.get(original.id);
          slot.editor.assertCurrent();
          if (latest) slot.view = this.view(latest);
        }
        slot.editor.assertCurrent();
        this.emit();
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
            const current: LeadEditEnvironment = {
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
    environment: LeadEditEnvironment,
  ): Promise<LeadSubmissionView> {
    slot.editor.assertCurrent();
    if (!slot.original) throw new LeadEditWorkflowError('unavailable');
    const original = slot.original;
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

  async openRecovery(
    leadId: string,
    environment: LeadEditEnvironment,
  ): Promise<LeadReceiptRecovery> {
    const opened = await this.run(
      environment,
      async () => {
        if (!environment.online()) throw new LeadEditWorkflowError('offline');
        const edit = await this.dependencies.loadAdmission(
          leadId,
          'receipt-recovery',
        );
        let registration: LeadEditCommandGrant | undefined;
        try {
          const proof = edit.proof();
          if (
            proof.purpose !== 'receipt-recovery' ||
            proof.authority.target.leadId !== leadId
          )
            throw new LeadEditWorkflowError('unavailable');
          registration = this.authority.admitGrant(edit);
          const captured = registration;
          const assertCurrent = () => this.assertGrant(edit, captured);
          let restart = true;
          const inspection = Symbol('lead-receipt-inspection');
          const recovery: LeadReceiptRecovery = Object.freeze({
            leadId,
            assertCurrent,
            nextPage: () =>
              this.run(
                environment,
                async () => {
                  assertCurrent();
                  if (!restart && this.inspectionOwner !== inspection)
                    throw new LeadEditWorkflowError('inspection-changed');
                  if (restart) this.inspectionOwner = inspection;
                  const page = await this.commands.inspectNext(restart);
                  assertCurrent();
                  restart = page.done;
                  const entries = page.entries
                    .filter(
                      (entry) =>
                        entry.operation === 'lead_edit' &&
                        ['sending', 'unknown', 'confirmed'].includes(
                          entry.state,
                        ) &&
                        parseUniversalLeadEditBody(entry.body).leadId ===
                          leadId,
                    )
                    .map((entry) => this.view(entry));
                  assertCurrent();
                  return Object.freeze({
                    entries: Object.freeze(entries),
                    done: page.done,
                  });
                },
                assertCurrent,
              ),
            check: (id: string, current: LeadEditEnvironment) =>
              this.run(
                current,
                async () => {
                  assertCurrent();
                  const entry = await this.commands.get(id);
                  assertCurrent();
                  if (
                    !entry ||
                    entry.operation !== 'lead_edit' ||
                    !['sending', 'unknown', 'confirmed'].includes(
                      entry.state,
                    ) ||
                    parseUniversalLeadEditBody(entry.body).leadId !== leadId
                  )
                    throw new LeadEditWorkflowError('unavailable');
                  if (entry.state !== 'confirmed') {
                    this.operation = {
                      action: 'receipt',
                      original: entry,
                      edit,
                      registration: captured,
                      environment: current,
                    };
                    const currentOperation = this.operation;
                    await this.runtime.operate('receipt', entry, current, () =>
                      this.assertOperation(currentOperation),
                    );
                  }
                  assertCurrent();
                  const latest = await this.commands.get(id);
                  assertCurrent();
                  if (!latest) throw new LeadEditWorkflowError('unavailable');
                  this.emit();
                  return this.view(latest);
                },
                assertCurrent,
              ),
          });
          assertCurrent();
          this.recoveries.set(leadId, { edit, registration, recovery });
          this.stops.add(edit.subscribeRetirement(() => this.emit()));
          this.emit();
          assertCurrent();
          return recovery;
        } catch (error) {
          registration?.close();
          edit.close();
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
    for (const slot of this.editors.values()) {
      slot.editor.draft.close();
      slot.edit.close();
    }
    for (const slot of this.recoveries.values()) slot.edit.close();
    this.stopTransport();
    this.emit();
    this.listeners.clear();
  }
}
