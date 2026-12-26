import {
  assertUniversalLeadCreateCatalog,
  parseUniversalLeadCreateBody,
  prepareRawUniversalLeadCreate,
  universalLeadCreateReceiptSchema,
  type UniversalLeadCreateExpected,
  type UniversalLeadCreateOrigin,
} from '@business-os/core/universal-lead-create';
import {
  universalLeadCreateExpected,
  universalLeadCreateOrigin,
  type UniversalLeadCreateAdmission,
} from '@business-os/core/universal-lead-create-admission';
import type { ScopedLeadCreateAdmission } from '../auth/lead-create-admission-transport.ts';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport.ts';
import { captureLeadCreateAdmission } from './lead-create-draft-admission.ts';
import { assertLeadCreateDraftData } from './lead-create-draft-data.ts';
import { sameOriginal, sameScope, type Command, type Entry } from './outbox.ts';
import {
  envelope as decodeEnvelope,
  entry as decodeEntry,
  original as decodeOriginal,
  identifier,
  safeInteger,
  sameEnvelope,
  sameEntry,
  sameOrigin,
} from './workspace-command-codec.ts';
import {
  WorkspaceCommandAccessError,
  WorkspaceCommandValidationError,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandAction,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
  type WorkspaceLeadCreateCommandEnvelope,
  type WorkspaceLeadCreateEnqueue,
} from './workspace-command-types.ts';
import type { ScopedWorkspaceStore, WorkspaceData } from './workspace-types.ts';

export type LeadCreateCaptureIdentity = Readonly<{
  draftId: string;
  submissionId?: string;
}>;
export type LeadCreateCommandGrant = Readonly<{
  purpose: UniversalLeadCreateAdmission['purpose'];
  draftId?: string;
  submissionId?: string;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;
export type LeadCreateDelivery = Readonly<{
  origin: UniversalLeadCreateOrigin;
  expected: UniversalLeadCreateExpected;
  assertCurrent: WorkspaceCommandGuard;
  subscribeRetirement(listener: () => void): () => void;
}>;
type Capture = ReturnType<typeof captureLeadCreateAdmission>;
type Slot = {
  key: string;
  input: ScopedLeadCreateAdmission;
  captured: Capture;
  proof: UniversalLeadCreateAdmission;
  identity?: LeadCreateCaptureIdentity;
  retired: boolean;
  stop: () => void;
  listeners: Set<() => void>;
  registration: LeadCreateCommandGrant;
};
function denied(): never {
  throw new WorkspaceCommandAccessError();
}
function currentEntry(input: Entry): Entry {
  const value = decodeEntry(input);
  if (value.operation !== 'lead_create') denied();
  parseUniversalLeadCreateBody(value.body);
  if (
    (['queued', 'cancelled'].includes(value.state) && value.attempts !== 0) ||
    (['sending', 'unknown', 'confirmed'].includes(value.state) &&
      value.attempts !== 1) ||
    !['queued', 'cancelled', 'sending', 'unknown', 'confirmed'].includes(
      value.state,
    )
  )
    denied();
  return value;
}
function receipt(value: WorkspaceLeadCreateCommandEnvelope, next: Entry) {
  if (typeof next.receipt !== 'string') denied();
  const result = universalLeadCreateReceiptSchema.parse(
    JSON.parse(next.receipt),
  );
  if (
    result.submissionId !== value.entry.id ||
    result.draftId !== value.origin.draftId
  )
    denied();
  return result;
}
function retained(
  input: WorkspaceCommandEnvelope,
): WorkspaceLeadCreateCommandEnvelope {
  const value = decodeEnvelope(input);
  if (value.version !== 4) denied();
  currentEntry(value.entry);
  if (value.entry.state === 'confirmed') receipt(value, value.entry);
  return value;
}
function transition(
  action: WorkspaceCommandAction,
  value: WorkspaceLeadCreateCommandEnvelope,
  next?: Entry,
) {
  const before = value.entry;
  if (action === 'retry') denied();
  if (action === 'read') {
    if (next !== undefined) denied();
    return;
  }
  if (action === 'dispatch') {
    if (
      before.state !== 'queued' ||
      before.attempts !== 0 ||
      before.receipt !== null
    )
      denied();
    if (next === undefined) return;
    if (
      next.state !== 'sending' ||
      next.attempts !== 1 ||
      next.receipt !== null
    )
      denied();
  } else {
    if (!next || next.attempts !== before.attempts) denied();
    if (action === 'hold') {
      if (
        before.state !== 'sending' ||
        next.state !== 'unknown' ||
        next.receipt !== null
      )
        denied();
    } else if (action === 'cancel') {
      if (
        before.state !== 'queued' ||
        before.attempts !== 0 ||
        next.state !== 'cancelled' ||
        next.receipt !== null
      )
        denied();
    } else if (action === 'confirm') {
      if (
        !['sending', 'unknown', 'confirmed'].includes(before.state) ||
        next.state !== 'confirmed'
      )
        denied();
      receipt(value, next);
      if (before.state === 'confirmed' && before.receipt !== next.receipt)
        denied();
    } else denied();
  }
  if (
    !sameOriginal(before, next) ||
    next.nextAttemptAt !== before.nextAttemptAt
  )
    denied();
}

/** Closed create policy for the existing workspace registry. Recovery keeps
 * old originals/origins and uses fresh, separate receipt authority. Neither
 * directory purpose can inspect a body, grant raw input access or dispatch. */
export class LeadCreateCommandAuthority implements WorkspaceCommandAuthority {
  private readonly store: ScopedWorkspaceStore;
  private readonly parent: LeadReadV2Admission;
  private closed = false;
  private readonly slots = new Map<string, Slot>();
  private readonly submissions = new Map<string, Slot>();
  private readonly observed = new Map<
    string,
    WorkspaceLeadCreateCommandEnvelope
  >();
  private latestObservation = -1;
  private latestTuple: string | null = null;
  private stopParent = () => {};
  private stopStore = () => {};
  constructor(store: ScopedWorkspaceStore, parent: LeadReadV2Admission) {
    this.store = store;
    this.parent = parent;
    try {
      this.assertCurrent();
      const stopParent = parent.subscribeRetirement(() => this.close());
      if (this.closed) stopParent();
      else this.stopParent = stopParent;
      this.assertCurrent();
      const stopStore = store.subscribe(() => {
        try {
          this.assertCurrent();
        } catch {
          /* permanently closed */
        }
      });
      if (this.closed) stopStore();
      else this.stopStore = stopStore;
      this.assertCurrent();
    } catch {
      this.close();
      denied();
    }
  }
  assertCurrent = () => {
    if (this.closed) denied();
    try {
      this.parent.assertInstalled(this.store);
      if (!this.store.isActive()) denied();
    } catch {
      this.close();
      denied();
    }
  };
  close = () => {
    if (this.closed) return;
    this.closed = true;
    this.stopParent();
    this.stopStore();
    for (const slot of [...this.slots.values()]) this.retire(slot);
    this.observed.clear();
  };
  private retire(slot: Slot) {
    if (slot.retired) return;
    slot.retired = true;
    const stop = slot.stop;
    slot.stop = () => {};
    try {
      stop();
    } finally {
      if (this.slots.get(slot.key) === slot) this.slots.delete(slot.key);
      if (
        slot.identity?.submissionId &&
        this.submissions.get(slot.identity.submissionId) === slot
      )
        this.submissions.delete(slot.identity.submissionId);
      for (const listener of [...slot.listeners]) {
        try {
          listener();
        } catch {
          /* observers do not grant access */
        }
      }
      slot.listeners.clear();
    }
  }
  private assertSlot(slot: Slot) {
    try {
      this.assertCurrent();
      if (slot.retired || this.slots.get(slot.key) !== slot) denied();
      slot.captured.assertCurrent();
      if (slot.retired || this.slots.get(slot.key) !== slot) denied();
      this.assertCurrent();
    } catch {
      this.retire(slot);
      denied();
    }
  }
  private pinned(slot: Slot, additional: () => void = () => {}) {
    const guard = () => {
      this.assertSlot(slot);
      additional();
      this.assertSlot(slot);
    };
    guard();
    return guard;
  }
  private subscribe(slot: Slot, listener: () => void) {
    if (typeof listener !== 'function') denied();
    try {
      this.assertSlot(slot);
    } catch {
      listener();
      return () => {};
    }
    slot.listeners.add(listener);
    return () => {
      slot.listeners.delete(listener);
    };
  }
  admitGrant(
    child: ScopedLeadCreateAdmission,
    supplied?: LeadCreateCaptureIdentity,
  ): LeadCreateCommandGrant {
    let installed: Slot | undefined;
    try {
      this.assertCurrent();
      child.assertParent(this.parent);
      child.assertCurrent();
      const initial = child.proof();
      const captured = captureLeadCreateAdmission(
        this.store,
        this.parent,
        child,
        initial.purpose,
      );
      const proof = captured.proof;
      let identity: LeadCreateCaptureIdentity | undefined;
      if (proof.purpose === 'command') {
        const draftId = proof.authority.target.draftId;
        if (
          supplied &&
          (Object.keys(supplied).some(
            (key) => key !== 'draftId' && key !== 'submissionId',
          ) ||
            supplied.draftId !== draftId)
        )
          denied();
        const submissionId =
          supplied?.submissionId === undefined
            ? undefined
            : identifier(supplied.submissionId);
        if (submissionId === draftId) denied();
        identity = Object.freeze({
          draftId,
          ...(submissionId ? { submissionId } : {}),
        });
      } else if (supplied !== undefined) denied();
      const key =
        proof.purpose +
        (proof.purpose === 'command' || proof.purpose === 'receipt-recovery'
          ? ':' + proof.authority.target.draftId
          : '');
      const old = this.slots.get(key);
      if (
        old?.input === child &&
        old.identity?.draftId === identity?.draftId &&
        old.identity?.submissionId === identity?.submissionId
      ) {
        this.assertSlot(old);
        return old.registration;
      }
      const observed = Date.parse(proof.authority.observedAt);
      if (observed < this.latestObservation) denied();
      const tuple = JSON.stringify([
        proof.authority.readAuthority.fingerprint,
        proof.authority.readAuthority.epochs.authorization,
        proof.authority.catalogEpoch,
        proof.authority.createEnrollment.generation,
      ]);
      if (this.latestTuple !== null && this.latestTuple !== tuple)
        for (const slot of [...this.slots.values()]) this.retire(slot);
      this.latestTuple = tuple;
      this.latestObservation = observed;
      if (identity?.submissionId) {
        const existing = this.submissions.get(identity.submissionId);
        if (existing && existing !== old) denied();
      }
      if (old) this.retire(old);
      const slot = {
        key,
        input: child,
        captured,
        proof,
        identity,
        retired: false,
        stop: () => {},
        listeners: new Set<() => void>(),
        registration: undefined as unknown as LeadCreateCommandGrant,
      };
      slot.registration = Object.freeze({
        purpose: proof.purpose,
        ...(proof.purpose === 'command' || proof.purpose === 'receipt-recovery'
          ? { draftId: proof.authority.target.draftId }
          : {}),
        ...(identity?.submissionId
          ? { submissionId: identity.submissionId }
          : {}),
        assertCurrent: () => this.assertSlot(slot),
        subscribeRetirement: (listener: () => void) =>
          this.subscribe(slot, listener),
        close: () => this.retire(slot),
      });
      installed = slot;
      this.slots.set(key, slot);
      if (identity?.submissionId)
        this.submissions.set(identity.submissionId, slot);
      const stop = captured.subscribeRetirement(() => this.retire(slot));
      if (slot.retired) stop();
      else slot.stop = stop;
      this.assertSlot(slot);
      return slot.registration;
    } catch {
      if (installed) this.retire(installed);
      denied();
    }
  }
  // New create originals are prepared only from the exact durable raw capture
  // by enqueueLeadCreate. Generic enqueue cannot supply an unrelated body.
  admit(_command: Command): never {
    void _command;
    return denied();
  }
  captureLeadCreate(input: WorkspaceLeadCreateEnqueue) {
    this.assertCurrent();
    const draftId = identifier(input.draftId),
      submissionId = identifier(input.submissionId);
    safeInteger(input.expectedRevision, 1);
    const slot = this.slots.get('command:' + draftId);
    if (
      !slot ||
      slot.proof.purpose !== 'command' ||
      slot.identity?.submissionId !== submissionId ||
      draftId === submissionId
    )
      denied();
    const proof = slot.proof;
    const origin = Object.freeze(universalLeadCreateOrigin(proof));
    const assertCurrent = this.pinned(slot);
    let prepared = false;
    return Object.freeze({
      origin,
      assertCurrent,
      prepare: (raw: WorkspaceData): Command => {
        assertCurrent();
        if (prepared) denied();
        prepared = true;
        assertLeadCreateDraftData(raw);
        let body: string;
        try {
          body = JSON.stringify(
            prepareRawUniversalLeadCreate(raw, proof.catalog),
          );
        } catch {
          assertCurrent();
          throw new WorkspaceCommandValidationError();
        }
        assertCurrent();
        const command = decodeOriginal({
          scope: this.parent.options.scope,
          id: submissionId,
          operation: 'lead_create',
          body,
        });
        parseUniversalLeadCreateBody(command.body);
        assertCurrent();
        return command;
      },
    });
  }
  captureLeadCreateDraftLookup(draftId: string) {
    this.assertCurrent();
    identifier(draftId);
    const slot = this.slots.get('command:' + draftId);
    if (!slot || slot.proof.purpose !== 'command') denied();
    const origin = Object.freeze(universalLeadCreateOrigin(slot.proof));
    const assertCurrent = this.pinned(slot);
    return Object.freeze({ origin, assertCurrent });
  }
  captureLeadCreateReceiptDirectory() {
    this.assertCurrent();
    const slot = this.slots.get('receipt-directory');
    if (!slot || slot.proof.purpose !== 'receipt-directory') denied();
    const assertCurrent = this.pinned(slot);
    return Object.freeze({
      assertCurrent,
      accepts: (input: WorkspaceCommandEnvelope) => {
        assertCurrent();
        if (input.version !== 4) return false;
        const value = retained(input);
        if (!sameScope(value.entry.scope, this.parent.options.scope)) denied();
        const result =
          ['sending', 'unknown', 'confirmed'].includes(value.entry.state) &&
          value.entry.attempts === 1;
        assertCurrent();
        return result;
      },
      subscribeRetirement: (listener: () => void) =>
        this.subscribe(slot, listener),
    });
  }
  private select(
    value: WorkspaceLeadCreateCommandEnvelope,
    action: WorkspaceCommandAction,
    recoveryOnly = false,
  ): Slot {
    if (!recoveryOnly) {
      const command = this.submissions.get(value.entry.id);
      if (
        command?.proof.purpose === 'command' &&
        command.identity?.draftId === value.origin.draftId &&
        sameOrigin(value.origin, universalLeadCreateOrigin(command.proof))
      ) {
        try {
          this.assertSlot(command);
          assertUniversalLeadCreateCatalog(
            parseUniversalLeadCreateBody(value.entry.body),
            command.proof.catalog,
          );
          return command;
        } catch {
          /* a separate, explicit recovery grant may still apply */
        }
      }
    }
    if (
      ['read', 'hold', 'confirm'].includes(action) &&
      ['sending', 'unknown', 'confirmed'].includes(value.entry.state)
    ) {
      const recovery = this.slots.get(
        'receipt-recovery:' + value.origin.draftId,
      );
      if (recovery?.proof.purpose === 'receipt-recovery') {
        this.assertSlot(recovery);
        return recovery;
      }
    }
    return denied();
  }
  capture(
    action: WorkspaceCommandAction,
    input: WorkspaceCommandEnvelope,
    next?: Entry,
  ): WorkspaceCommandGuard {
    try {
      this.assertCurrent();
      const value = retained(input),
        after = next === undefined ? undefined : currentEntry(next);
      if (!sameScope(value.entry.scope, this.parent.options.scope)) denied();
      transition(action, value, after);
      const slot = this.select(value, action);
      const guard = this.pinned(slot, () => {
        if (
          !sameEnvelope(value, retained(input)) ||
          (next === undefined
            ? after !== undefined
            : !after || !sameEntry(after, currentEntry(next)))
        )
          denied();
        transition(action, value, after);
      });
      this.observed.set(value.entry.id, value);
      while (this.observed.size > 128)
        this.observed.delete(this.observed.keys().next().value!);
      return guard;
    } catch {
      denied();
    }
  }
  captureDelivery(
    input: Entry,
    mode: 'commit' | 'receipt',
  ): LeadCreateDelivery {
    try {
      this.assertCurrent();
      if (mode !== 'commit' && mode !== 'receipt') denied();
      const value = currentEntry(input),
        saved = this.observed.get(value.id);
      if (
        !saved ||
        !sameOriginal(saved.entry, value) ||
        !sameScope(value.scope, this.parent.options.scope)
      )
        denied();
      let slot: Slot;
      if (mode === 'commit') {
        if (value.state !== 'sending' || value.attempts !== 1) denied();
        slot = this.select({ ...saved, entry: value }, 'dispatch');
        if (slot.proof.purpose !== 'command') denied();
      } else {
        if (!['sending', 'unknown', 'confirmed'].includes(value.state))
          denied();
        slot = this.select({ ...saved, entry: value }, 'read', true);
      }
      const expected = Object.freeze(universalLeadCreateExpected(slot.proof));
      const origin = Object.freeze({ ...saved.origin });
      const assertCurrent = this.pinned(slot, () => {
        if (!sameEntry(value, currentEntry(input))) denied();
      });
      return Object.freeze({
        origin,
        expected,
        assertCurrent,
        subscribeRetirement: (listener: () => void) =>
          this.subscribe(slot, listener),
      });
    } catch {
      denied();
    }
  }
}
