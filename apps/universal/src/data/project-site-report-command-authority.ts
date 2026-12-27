import {
  decodeUniversalProjectSiteReportAdmission,
  projectSiteReportAdmissionCorrelation,
} from '@business-os/core/universal-project-site-report-admission';
import type {
  UniversalProjectSiteReportAdmission,
  UniversalProjectSiteReportCorrelation,
} from '@business-os/core/universal-project-site-report-admission';
import { parseUniversalSiteReportBody } from '@business-os/core/universal-project-site-report';
import {
  PROJECT_DAILY_REPORT_FIELDS,
  projectDailyReportReceiptSchema,
  validateProjectDailyReportSubmission,
} from '@business-os/core/project-daily-report';
import { sameOriginal, sameScope } from './outbox.ts';
import type { Command, Entry } from './outbox.ts';
import {
  entry as decodeEntry,
  envelope as decodeEnvelope,
  identifier,
  original as decodeOriginal,
  sameEntry,
  sameEnvelope,
  sameOrigin,
} from './workspace-command-codec.ts';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandAction,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
  type WorkspaceProjectSiteReportCommandEnvelope,
  type WorkspaceProjectSiteReportCommandOrigin,
} from './workspace-command-types.ts';
import type {
  WorkspaceProjectSiteReportAdmissionHandle,
  WorkspaceProjectSiteReportReadParent,
} from './project-site-report-draft-admission.ts';
import type { ScopedWorkspaceStore } from './workspace-types.ts';

type CommandProof = Extract<
  UniversalProjectSiteReportAdmission,
  { purpose: 'command' }
>;
export type ProjectSiteReportCaptureIdentity = Readonly<{
  draftId: string;
  submissionId?: string;
}>;
export type ProjectSiteReportCommandGrant = Readonly<{
  purpose: UniversalProjectSiteReportAdmission['purpose'];
  projectId: string;
  draftId?: string;
  submissionId?: string;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
  close(): void;
}>;
export type ProjectSiteReportDelivery = Readonly<{
  origin: Readonly<{ projectId: string; projectIncarnation: string }>;
  expected: UniversalProjectSiteReportCorrelation;
  assertCurrent: WorkspaceCommandGuard;
  subscribeRetirement(listener: () => void): () => void;
}>;
type Slot = {
  key: string;
  input: WorkspaceProjectSiteReportAdmissionHandle;
  proof: UniversalProjectSiteReportAdmission;
  identity?: ProjectSiteReportCaptureIdentity;
  retired: boolean;
  stop: () => void;
  listeners: Set<() => void>;
  registration: ProjectSiteReportCommandGrant;
};

function denied(): never {
  throw new WorkspaceCommandAccessError();
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function proofIdentity(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(proofIdentity).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + proofIdentity(record[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
function originFor(
  proof: CommandProof,
  draftId: string,
): WorkspaceProjectSiteReportCommandOrigin {
  const authority = proof.authority;
  const read = authority.readAuthority;
  return Object.freeze({
    kind: 'project-site-report-v1',
    readFingerprint: read.fingerprint,
    authorityFingerprint: authority.fingerprint,
    authorizationEpoch: read.epochs.authorization,
    enrollmentGeneration: authority.enrollment.generation,
    projectId: authority.target.projectId,
    branchId: authority.target.branchId,
    projectIncarnation: authority.target.projectIncarnation,
    draftId: identifier(draftId),
    reportContext: authority.reportTarget.context,
  });
}
function original(command: Command) {
  const value = decodeOriginal(command);
  if (value.operation !== 'site_report') denied();
  parseUniversalSiteReportBody(value.body);
  return value;
}
function receipt(entry: Entry) {
  if (typeof entry.receipt !== 'string') denied();
  const parsed = projectDailyReportReceiptSchema.parse(
    JSON.parse(entry.receipt),
  );
  const body = parseUniversalSiteReportBody(entry.body);
  if (
    parsed.projectId !== body.projectId ||
    parsed.submissionId !== entry.id ||
    parsed.target.context !== body.target.context ||
    PROJECT_DAILY_REPORT_FIELDS.some(
      (field) => parsed.values[field] !== body.values[field],
    )
  )
    denied();
  return parsed;
}
function currentEntry(input: Entry): Entry {
  const value = decodeEntry(input);
  original({
    scope: value.scope,
    id: value.id,
    operation: value.operation,
    body: value.body,
  });
  if (
    (['queued', 'cancelled'].includes(value.state) && value.attempts !== 0) ||
    (['sending', 'unknown', 'confirmed'].includes(value.state) &&
      value.attempts !== 1)
  )
    denied();
  if (value.state === 'confirmed') receipt(value);
  return value;
}
function retained(
  input: WorkspaceCommandEnvelope,
): WorkspaceProjectSiteReportCommandEnvelope {
  const value = decodeEnvelope(input);
  if (value.version !== 5) denied();
  currentEntry(value.entry);
  return value;
}
function transition(
  action: WorkspaceCommandAction,
  before: Entry,
  next?: Entry,
): void {
  if (action === 'retry') denied(); // No authoritative non-commit proof exists.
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
    if (next === undefined) return; // bounded queue eligibility only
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
      receipt(next);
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

/** One live operation policy for the existing registry, not another outbox.
 * Persisted origins/bindings are never reopened as permission. Receipt grants
 * may see only previously sent originals of this exact project incarnation. */
export class ProjectSiteReportCommandAuthority implements WorkspaceCommandAuthority {
  private closed = false;
  private readonly slots = new Map<string, Slot>();
  private readonly submissions = new Map<string, Slot>();
  private readonly observed = new Map<
    string,
    WorkspaceProjectSiteReportCommandEnvelope
  >();
  private stopParent = () => {};
  private stopStore = () => {};
  private readonly store: ScopedWorkspaceStore;
  private readonly parent: WorkspaceProjectSiteReportReadParent;
  constructor(
    store: ScopedWorkspaceStore,
    parent: WorkspaceProjectSiteReportReadParent,
  ) {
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
          /* permanent retirement */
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
      if (
        this.store.mode !== 'verified' ||
        this.parent.options.access.kind !== 'verified'
      )
        denied();
      this.parent.assertInstalled(this.store);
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
          /* isolated retirement observer */
        }
      }
      slot.listeners.clear();
    }
  }
  private assertSlot(slot: Slot) {
    try {
      this.assertCurrent();
      if (slot.retired || this.slots.get(slot.key) !== slot) denied();
      slot.input.assertParent(this.parent);
      slot.input.assertCurrent();
      if (proofIdentity(slot.proof) !== proofIdentity(slot.input.proof()))
        denied();
      this.assertCurrent();
      if (slot.retired || this.slots.get(slot.key) !== slot) denied();
    } catch {
      this.retire(slot);
      denied();
    }
  }
  private pinned(
    slot: Slot,
    check: WorkspaceCommandGuard,
  ): WorkspaceCommandGuard {
    let retired = false;
    const guard = () => {
      if (retired) denied();
      try {
        this.assertSlot(slot);
        check();
        this.assertSlot(slot);
      } catch {
        retired = true;
        denied();
      }
    };
    guard();
    return guard;
  }
  admitGrant(
    input: WorkspaceProjectSiteReportAdmissionHandle,
    identity?: ProjectSiteReportCaptureIdentity,
  ): ProjectSiteReportCommandGrant {
    let installed: Slot | undefined;
    try {
      this.assertCurrent();
      input.assertParent(this.parent);
      input.assertCurrent();
      const raw = input.proof();
      const proof = freeze(
        decodeUniversalProjectSiteReportAdmission(raw, {
          version: 1,
          requestId: raw.requestId,
          scope: this.parent.options.scope,
          projectId: raw.authority.target.projectId,
          purpose: raw.purpose,
        }),
      );
      const access = this.parent.options.access;
      if (
        access.kind !== 'verified' ||
        proof.authority.readAuthority.fingerprint !== access.fingerprint
      )
        denied();
      let copied: ProjectSiteReportCaptureIdentity | undefined;
      if (proof.purpose === 'command') {
        if (
          !identity ||
          typeof identity !== 'object' ||
          Array.isArray(identity) ||
          Object.keys(identity).some(
            (key) => key !== 'draftId' && key !== 'submissionId',
          )
        )
          denied();
        const draftId = identifier(identity.draftId);
        const submissionId =
          identity.submissionId === undefined
            ? undefined
            : identifier(identity.submissionId);
        if (submissionId === draftId) denied();
        copied = Object.freeze({
          draftId,
          ...(submissionId ? { submissionId } : {}),
        });
      } else if (identity !== undefined) denied();
      const key = copied ? 'draft:' + copied.draftId : 'receipt-recovery';
      const existing = this.slots.get(key);
      if (
        existing &&
        existing.input === input &&
        existing.identity?.submissionId === copied?.submissionId
      ) {
        this.assertSlot(existing);
        return existing.registration;
      }
      if (copied?.submissionId) {
        const occupied = this.submissions.get(copied.submissionId);
        if (occupied && occupied !== existing) denied();
      }
      if (existing) this.retire(existing); // lookup→pair never renews its captured guards
      const slot: Slot = {
        key,
        input,
        proof,
        ...(copied ? { identity: copied } : {}),
        retired: false,
        stop: () => {},
        listeners: new Set(),
        registration: Object.freeze({
          purpose: proof.purpose,
          projectId: proof.authority.target.projectId,
          ...copied,
          assertCurrent: () => this.assertSlot(slot),
          close: () => this.retire(slot),
          subscribeRetirement: (listener) => this.subscribeSlot(slot, listener),
        }),
      };
      installed = slot;
      this.slots.set(key, slot);
      if (copied?.submissionId) this.submissions.set(copied.submissionId, slot);
      const stop = input.subscribeRetirement(() => this.retire(slot));
      if (slot.retired) stop();
      else slot.stop = stop;
      this.assertSlot(slot);
      return slot.registration;
    } catch {
      if (installed) this.retire(installed);
      denied();
    }
  }
  private subscribeSlot(slot: Slot, listener: () => void): () => void {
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
  captureSiteReportDraftLookup(draftId: string) {
    try {
      this.assertCurrent();
      identifier(draftId);
      const slot = this.slots.get('draft:' + draftId);
      if (
        !slot ||
        slot.proof.purpose !== 'command' ||
        slot.identity?.draftId !== draftId
      )
        denied();
      const origin = originFor(slot.proof, draftId);
      const assertCurrent = this.pinned(slot, () => {
        if (
          slot.proof.purpose !== 'command' ||
          !sameOrigin(origin, originFor(slot.proof, draftId))
        )
          denied();
      });
      return Object.freeze({ origin, assertCurrent });
    } catch {
      denied();
    }
  }
  admit(input: Command) {
    try {
      this.assertCurrent();
      const command = original(input);
      if (!sameScope(command.scope, this.parent.options.scope)) denied();
      const slot = this.submissions.get(command.id);
      if (
        !slot ||
        slot.proof.purpose !== 'command' ||
        !slot.identity ||
        slot.identity.submissionId !== command.id
      )
        denied();
      const origin = originFor(slot.proof, slot.identity.draftId);
      const body = parseUniversalSiteReportBody(command.body);
      if (
        body.projectId !== origin.projectId ||
        body.target.context !== origin.reportContext
      )
        denied();
      validateProjectDailyReportSubmission(
        body.values,
        slot.proof.authority.policy,
      );
      const assertCurrent = this.pinned(slot, () => {
        if (
          !sameOriginal(command, original(input)) ||
          slot.proof.purpose !== 'command' ||
          !sameOrigin(origin, originFor(slot.proof, slot.identity!.draftId))
        )
          denied();
      });
      return Object.freeze({ origin, assertCurrent });
    } catch {
      denied();
    }
  }
  private select(
    value: WorkspaceProjectSiteReportCommandEnvelope,
    action: WorkspaceCommandAction,
    recoveryOnly = false,
  ): Slot {
    if (!recoveryOnly) {
      const slot = this.submissions.get(value.entry.id);
      if (
        slot?.proof.purpose === 'command' &&
        slot.identity &&
        sameOrigin(value.origin, originFor(slot.proof, slot.identity.draftId))
      ) {
        try {
          this.assertSlot(slot);
          return slot;
        } catch {
          /* explicit recovery only */
        }
      }
    }
    if (
      ['read', 'hold', 'confirm'].includes(action) &&
      ['sending', 'unknown', 'confirmed'].includes(value.entry.state)
    ) {
      const recovery = this.slots.get('receipt-recovery');
      if (
        recovery?.proof.purpose === 'receipt-recovery' &&
        recovery.proof.authority.target.projectId === value.origin.projectId &&
        recovery.proof.authority.target.projectIncarnation ===
          value.origin.projectIncarnation
      ) {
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
      const value = retained(input);
      const after = next === undefined ? undefined : currentEntry(next);
      if (!sameScope(value.entry.scope, this.parent.options.scope)) denied();
      transition(action, value.entry, after);
      const slot = this.select(value, action);
      const guard = this.pinned(slot, () => {
        if (
          !sameEnvelope(value, retained(input)) ||
          (next === undefined
            ? after !== undefined
            : !after || !sameEntry(after, currentEntry(next)))
        )
          denied();
        transition(action, value.entry, after);
      });
      this.observed.set(value.entry.id, value);
      // Delivery bridges only recently captured private rows. A later action
      // rereads through the same command store; this is not another outbox or
      // an unbounded recovery cache.
      while (this.observed.size > 128)
        this.observed.delete(this.observed.keys().next().value!);
      return guard;
    } catch {
      denied();
    }
  }
  /** Called only after the existing worker's durable claim/read. Correlation
   * comes from a privately observed retained original, not the current header. */
  captureDelivery(
    input: Entry,
    mode: 'commit' | 'receipt',
  ): ProjectSiteReportDelivery {
    try {
      this.assertCurrent();
      if (mode !== 'commit' && mode !== 'receipt') denied();
      const value = currentEntry(input);
      const saved = this.observed.get(value.id);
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
      const expected = Object.freeze(
        projectSiteReportAdmissionCorrelation(slot.proof),
      );
      const origin = Object.freeze({
        projectId: saved.origin.projectId,
        projectIncarnation: saved.origin.projectIncarnation,
      });
      const assertCurrent = this.pinned(slot, () => {
        if (
          !sameEntry(value, currentEntry(input)) ||
          expected.projectIncarnation !== origin.projectIncarnation
        )
          denied();
      });
      return Object.freeze({
        origin,
        expected,
        assertCurrent,
        subscribeRetirement: (listener: () => void) =>
          this.subscribeSlot(slot, listener),
      });
    } catch {
      denied();
    }
  }
}
