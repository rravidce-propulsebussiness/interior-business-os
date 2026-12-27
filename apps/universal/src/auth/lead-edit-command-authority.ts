import {
  decodeUniversalLeadEditAdmission,
  sameUniversalLeadEditAdmissionIdentity,
  type UniversalLeadEditAdmission,
  type UniversalLeadEditAdmissionPurpose,
} from '@business-os/core/universal-lead-edit-admission';
import {
  parseUniversalLeadEditBody,
  universalLeadEditOriginalSchema,
  universalLeadEditReceiptSchema,
  UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION,
  UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES,
  type UniversalLeadEditOriginal,
} from '@business-os/core/universal-lead-edit';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import {
  sameOriginal,
  sameScope,
  type Command,
  type Entry,
} from '../data/outbox';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandAction,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandDraftHandoff,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
  type WorkspaceLeadCommandOrigin as WorkspaceCommandOrigin,
  type WorkspaceLeadCommandEnvelope,
} from '../data/workspace-command-types';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import type { ScopedLeadEditAdmission } from './lead-edit-admission-transport';
import type { LeadReadV2Admission } from './lead-read-v2-transport';
import { parseUntrustedJson } from './http-response';

type CommandProof = Extract<UniversalLeadEditAdmission, { purpose: 'command' }>;
export type LeadEditCommandGrant = Readonly<{
  leadId: string;
  purpose: UniversalLeadEditAdmissionPurpose;
  assertCurrent(): void;
  /** Retires only this policy registration, not a shared draft/transport handle. */
  close(): void;
}>;
type GrantSlot = {
  key: string;
  input: ScopedLeadEditAdmission;
  proof: UniversalLeadEditAdmission;
  retired: boolean;
  stop: () => void;
  registration: LeadEditCommandGrant;
};

function denied(): never {
  throw new WorkspaceCommandAccessError();
}
function exactObject(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  )
    denied();
  return value as Record<string, unknown>;
}
function uuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    universalLeadIdentitySchema.safeParse(value).success
  );
}
function fingerprint(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
function immutableOrigin(raw: unknown): WorkspaceCommandOrigin {
  const value = exactObject(raw, [
    'kind',
    'readFingerprint',
    'editFingerprint',
    'enrollmentGeneration',
    'leadId',
    'branchId',
    'baseVersion',
  ]);
  const {
    readFingerprint,
    editFingerprint,
    enrollmentGeneration,
    leadId,
    branchId,
    baseVersion,
  } = value;
  if (
    value.kind !== 'lead-edit-v1' ||
    !fingerprint(readFingerprint) ||
    !fingerprint(editFingerprint) ||
    !uuid(enrollmentGeneration) ||
    !uuid(leadId) ||
    (branchId !== null && !uuid(branchId)) ||
    typeof baseVersion !== 'number' ||
    !Number.isInteger(baseVersion) ||
    baseVersion < 1 ||
    baseVersion > UNIVERSAL_LEAD_EDIT_MAX_BASE_VERSION
  )
    denied();
  return Object.freeze({
    kind: 'lead-edit-v1',
    readFingerprint,
    editFingerprint,
    enrollmentGeneration,
    leadId,
    branchId,
    baseVersion,
  });
}
function sameOrigin(a: WorkspaceCommandOrigin, b: WorkspaceCommandOrigin) {
  return (
    a.kind === b.kind &&
    a.readFingerprint === b.readFingerprint &&
    a.editFingerprint === b.editFingerprint &&
    a.enrollmentGeneration === b.enrollmentGeneration &&
    a.leadId === b.leadId &&
    a.branchId === b.branchId &&
    a.baseVersion === b.baseVersion
  );
}
function sameEntry(a: Entry, b: Entry) {
  return (
    sameOriginal(a, b) &&
    a.state === b.state &&
    a.attempts === b.attempts &&
    a.nextAttemptAt === b.nextAttemptAt &&
    a.receipt === b.receipt
  );
}
function originFor(proof: CommandProof): WorkspaceCommandOrigin {
  return Object.freeze({
    kind: 'lead-edit-v1',
    readFingerprint: proof.authority.readAuthority.fingerprint,
    editFingerprint: proof.authority.fingerprint,
    enrollmentGeneration: proof.authority.editEnrollment.generation,
    leadId: proof.authority.target.leadId,
    branchId: proof.authority.target.branchId,
    baseVersion: proof.baseline.baseVersion,
  });
}
function immutableOriginal(command: Command): UniversalLeadEditOriginal {
  const value = universalLeadEditOriginalSchema.parse(command);
  parseUntrustedJson(value.body);
  return Object.freeze({ ...value, scope: Object.freeze({ ...value.scope }) });
}
function validateReceipt(entry: Entry) {
  if (
    typeof entry.receipt !== 'string' ||
    new TextEncoder().encode(entry.receipt).byteLength >
      UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES
  )
    denied();
  const receipt = universalLeadEditReceiptSchema.parse(
    parseUntrustedJson(entry.receipt),
  );
  const body = parseUniversalLeadEditBody(entry.body);
  if (
    receipt.submissionId !== entry.id ||
    receipt.leadId !== body.leadId ||
    receipt.baseVersion !== body.baseVersion ||
    receipt.committedVersion !== body.baseVersion + 1
  )
    denied();
  return receipt;
}
function immutableEntry(raw: Entry): Entry {
  const shape = exactObject(raw, [
    'scope',
    'id',
    'operation',
    'body',
    'state',
    'attempts',
    'nextAttemptAt',
    'receipt',
  ]);
  const original = immutableOriginal({
    scope: raw.scope,
    id: raw.id,
    operation: raw.operation,
    body: raw.body,
  });
  const { state, attempts, nextAttemptAt, receipt } = shape;
  if (
    typeof state !== 'string' ||
    ![
      'queued',
      'sending',
      'unknown',
      'confirmed',
      'rejected',
      'cancelled',
    ].includes(state) ||
    typeof attempts !== 'number' ||
    !Number.isSafeInteger(attempts) ||
    attempts < 0 ||
    typeof nextAttemptAt !== 'number' ||
    !Number.isSafeInteger(nextAttemptAt) ||
    nextAttemptAt < 0 ||
    (receipt !== null && typeof receipt !== 'string')
  )
    denied();
  const value: Entry = {
    ...original,
    state: state as Entry['state'],
    attempts,
    nextAttemptAt,
    receipt,
  };
  if (
    (['queued', 'cancelled'].includes(value.state) && value.attempts !== 0) ||
    (['sending', 'unknown', 'confirmed'].includes(value.state) &&
      value.attempts < 1)
  )
    denied();
  if (value.state === 'confirmed') validateReceipt(value);
  else if (value.receipt !== null) denied();
  return Object.freeze({ ...value, scope: Object.freeze({ ...value.scope }) });
}
function immutableEnvelope(
  raw: WorkspaceCommandEnvelope,
): WorkspaceLeadCommandEnvelope {
  exactObject(
    raw,
    raw?.version === 2
      ? ['version', 'entry', 'origin', 'submittedDraft']
      : ['version', 'entry', 'origin'],
  );
  if (raw.version !== 1 && raw.version !== 2) denied();
  const entry = immutableEntry(raw.entry);
  const origin = immutableOrigin(raw.origin);
  const body = parseUniversalLeadEditBody(entry.body);
  if (body.leadId !== origin.leadId || body.baseVersion !== origin.baseVersion)
    denied();
  if (raw.version === 1) return Object.freeze({ version: 1, entry, origin });
  let submittedDraft: Readonly<{ revision: number }> | null = null;
  if (raw.submittedDraft !== null) {
    const link = exactObject(raw.submittedDraft, ['revision']);
    if (
      typeof link.revision !== 'number' ||
      !Number.isSafeInteger(link.revision) ||
      link.revision < 1 ||
      link.revision > Number.MAX_SAFE_INTEGER - 2
    )
      denied();
    submittedDraft = Object.freeze({ revision: link.revision });
  }
  return Object.freeze({ version: 2, entry, origin, submittedDraft });
}

function sameEnvelope(
  left: WorkspaceLeadCommandEnvelope,
  right: WorkspaceLeadCommandEnvelope,
) {
  return (
    sameEntry(left.entry, right.entry) &&
    sameOrigin(left.origin, right.origin) &&
    left.version === right.version &&
    (left.version === 1 ||
      (right.version === 2 &&
        left.submittedDraft?.revision === right.submittedDraft?.revision))
  );
}

function assertTransition(
  action: WorkspaceCommandAction,
  before: Entry,
  next?: Entry,
) {
  if (action === 'retry') denied(); // No canonical proof of non-commit exists for this lane.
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
    // A no-next guard is only the existing bounded queue scan's eligibility check.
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
      validateReceipt(next);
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

/** Live policy for the existing command store. Origin metadata is correlation
 * only; it cannot reopen authority or turn receipt recovery into dispatch. */
export class LeadEditCommandAuthority implements WorkspaceCommandAuthority {
  private closed = false;
  private readonly slots = new Map<string, GrantSlot>();
  private readonly inputs = new WeakMap<ScopedLeadEditAdmission, GrantSlot>();
  private stopParent = () => {};
  private stopStore = () => {};
  constructor(
    private readonly store: ScopedWorkspaceStore,
    private readonly parent: LeadReadV2Admission,
  ) {
    try {
      this.assertCurrent();
      this.stopParent = parent.subscribeRetirement(() => this.close());
      this.assertCurrent();
      this.stopStore = store.subscribe(() => {
        try {
          this.assertCurrent();
        } catch {
          /* retirement is permanent */
        }
      });
      this.assertCurrent();
    } catch {
      this.close();
      this.stopParent();
      this.stopStore();
      denied();
    }
  }
  assertCurrent = () => {
    if (this.closed) denied();
    try {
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
  };
  private retire(slot: GrantSlot) {
    slot.retired = true;
    const stop = slot.stop;
    slot.stop = () => {};
    try {
      stop();
    } finally {
      if (this.slots.get(slot.key) === slot) this.slots.delete(slot.key);
    }
  }
  private assertSlot(slot: GrantSlot) {
    try {
      this.assertCurrent();
      if (slot.retired || this.slots.get(slot.key) !== slot) denied();
      slot.input.assertParent(this.parent);
      slot.input.assertCurrent();
      const current = slot.input.proof();
      if (
        !sameUniversalLeadEditAdmissionIdentity(slot.proof, current) ||
        current.requestId !== slot.proof.requestId ||
        current.authority.observedAt !== slot.proof.authority.observedAt ||
        current.authority.expiresAt !== slot.proof.authority.expiresAt ||
        current.authority.readAuthority.observedAt !==
          slot.proof.authority.readAuthority.observedAt ||
        current.authority.readAuthority.expiresAt !==
          slot.proof.authority.readAuthority.expiresAt
      )
        denied();
      this.assertCurrent();
      if (slot.retired || this.slots.get(slot.key) !== slot) denied();
    } catch {
      this.retire(slot);
      denied();
    }
  }
  admitGrant(edit: ScopedLeadEditAdmission): LeadEditCommandGrant {
    let installed: GrantSlot | undefined;
    try {
      this.assertCurrent();
      edit.assertParent(this.parent);
      edit.assertCurrent();
      const raw = edit.proof();
      const proof = decodeUniversalLeadEditAdmission(raw, {
        version: 1,
        scope: this.parent.options.scope,
        requestId: raw.requestId,
        leadId: raw.authority.target.leadId,
        purpose: raw.purpose,
      });
      const access = this.parent.options.access;
      if (
        access.kind !== 'verified' ||
        proof.authority.readAuthority.fingerprint !== access.fingerprint
      )
        denied();
      const before = this.inputs.get(edit);
      if (before) {
        this.assertSlot(before);
        return before.registration;
      }
      const key = `${proof.authority.target.leadId}:${proof.purpose}`;
      const previous = this.slots.get(key);
      if (previous) this.retire(previous);
      const slot: GrantSlot = {
        key,
        input: edit,
        proof,
        retired: false,
        stop: () => {},
        registration: Object.freeze({
          leadId: proof.authority.target.leadId,
          purpose: proof.purpose,
          assertCurrent: () => this.assertSlot(slot),
          close: () => this.retire(slot),
        }),
      };
      installed = slot;
      this.inputs.set(edit, slot);
      this.slots.set(key, slot);
      slot.stop = edit.subscribeRetirement(() => this.retire(slot));
      this.assertSlot(slot);
      return slot.registration;
    } catch {
      if (installed) this.retire(installed);
      denied();
    }
  }
  private pinned(slot: GrantSlot, check: () => void): WorkspaceCommandGuard {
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
  admit(command: Command) {
    try {
      this.assertCurrent();
      const original = immutableOriginal(command);
      const body = parseUniversalLeadEditBody(original.body);
      if (!sameScope(original.scope, this.parent.options.scope)) denied();
      const slot = this.slots.get(`${body.leadId}:command`);
      if (!slot || slot.proof.purpose !== 'command') denied();
      this.assertSlot(slot);
      const origin = originFor(slot.proof);
      if (body.baseVersion !== origin.baseVersion) denied();
      const assertCurrent = this.pinned(slot, () => {
        if (!sameOriginal(original, immutableOriginal(command))) denied();
        if (
          slot.proof.purpose !== 'command' ||
          !sameOrigin(origin, originFor(slot.proof))
        )
          denied();
      });
      return Object.freeze({ origin, assertCurrent });
    } catch {
      denied();
    }
  }
  capture(
    action: WorkspaceCommandAction,
    envelope: WorkspaceCommandEnvelope,
    next?: Entry,
  ): WorkspaceCommandGuard {
    try {
      this.assertCurrent();
      const original = immutableEnvelope(envelope);
      const transition = next === undefined ? undefined : immutableEntry(next);
      if (!sameScope(original.entry.scope, this.parent.options.scope)) denied();
      assertTransition(action, original.entry, transition);
      let selected: GrantSlot | undefined;
      const command = this.slots.get(`${original.origin.leadId}:command`);
      if (
        command?.proof.purpose === 'command' &&
        sameOrigin(original.origin, originFor(command.proof))
      ) {
        try {
          this.assertSlot(command);
          selected = command;
        } catch {
          /* consider explicit recovery only */
        }
      }
      if (
        !selected &&
        ['read', 'hold', 'confirm'].includes(action) &&
        ['sending', 'unknown', 'confirmed'].includes(original.entry.state)
      ) {
        const recovery = this.slots.get(
          `${original.origin.leadId}:receipt-recovery`,
        );
        if (recovery?.proof.purpose === 'receipt-recovery') {
          this.assertSlot(recovery);
          selected = recovery;
        }
      }
      if (!selected) denied();
      return this.pinned(selected, () => {
        const current = immutableEnvelope(envelope);
        if (!sameEnvelope(original, current)) denied();
        if (
          next === undefined
            ? transition !== undefined
            : transition === undefined ||
              !sameEntry(transition, immutableEntry(next))
        )
          denied();
        assertTransition(action, original.entry, transition);
      });
    } catch {
      denied();
    }
  }

  captureDraftCompletion(
    envelope: WorkspaceCommandEnvelope,
    confirmed: Entry,
  ): WorkspaceCommandGuard | null {
    try {
      this.assertCurrent();
      const retained = immutableEnvelope(envelope);
      const next = immutableEntry(confirmed);
      assertTransition('confirm', retained.entry, next);
      if (!sameScope(retained.entry.scope, this.parent.options.scope)) denied();
      if (retained.version !== 2 || !retained.submittedDraft) return null;
      const receipt = validateReceipt(next);
      const previous = retained.origin;
      let selected: GrantSlot | undefined;
      const command = this.slots.get(`${previous.leadId}:command`);
      if (
        command?.proof.purpose === 'command' &&
        sameOrigin(previous, originFor(command.proof))
      ) {
        try {
          this.assertSlot(command);
          selected = command;
        } catch {
          /* A separately admitted recovery may still record this receipt. */
        }
      }
      if (!selected) {
        const recovery = this.slots.get(`${previous.leadId}:receipt-recovery`);
        if (
          recovery?.proof.purpose === 'receipt-recovery' &&
          recovery.proof.authority.readAuthority.fingerprint ===
            previous.readFingerprint &&
          recovery.proof.authority.editEnrollment.generation ===
            previous.enrollmentGeneration &&
          recovery.proof.authority.target.branchId === previous.branchId &&
          recovery.proof.authority.target.currentVersion ===
            receipt.committedVersion
        ) {
          try {
            this.assertSlot(recovery);
            selected = recovery;
          } catch {
            /* Completion is optional; historical confirmation remains separate. */
          }
        }
      }
      if (!selected) return null;
      return this.pinned(selected, () => {
        if (
          !sameEnvelope(retained, immutableEnvelope(envelope)) ||
          !sameEntry(next, immutableEntry(confirmed))
        )
          denied();
        assertTransition('confirm', retained.entry, next);
      });
    } catch {
      denied();
    }
  }

  captureDraftHandoff(
    envelope: WorkspaceCommandEnvelope,
  ): WorkspaceCommandDraftHandoff {
    try {
      this.assertCurrent();
      const retained = immutableEnvelope(envelope);
      if (
        retained.version !== 2 ||
        !retained.submittedDraft ||
        retained.entry.state !== 'confirmed' ||
        !sameScope(retained.entry.scope, this.parent.options.scope)
      )
        denied();
      const receipt = validateReceipt(retained.entry);
      const slot = this.slots.get(`${retained.origin.leadId}:command`);
      if (!slot || slot.proof.purpose !== 'command') denied();
      this.assertSlot(slot);
      const fresh = originFor(slot.proof);
      if (
        fresh.readFingerprint !== retained.origin.readFingerprint ||
        fresh.enrollmentGeneration !== retained.origin.enrollmentGeneration ||
        fresh.leadId !== retained.origin.leadId ||
        fresh.branchId !== retained.origin.branchId ||
        fresh.baseVersion !== receipt.committedVersion
      )
        denied();
      const fields = Object.freeze({ ...slot.proof.baseline.fields });
      const assertCurrent = this.pinned(slot, () => {
        if (
          !sameEnvelope(retained, immutableEnvelope(envelope)) ||
          slot.proof.purpose !== 'command' ||
          !sameOrigin(fresh, originFor(slot.proof))
        )
          denied();
      });
      return Object.freeze({ origin: fresh, fields, assertCurrent });
    } catch {
      denied();
    }
  }
}
