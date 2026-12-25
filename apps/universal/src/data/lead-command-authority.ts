import type { Command, Entry } from './outbox.ts';
import {
  envelope as decodeEnvelope,
  original as decodeOriginal,
  origin as decodeOrigin,
} from './workspace-command-codec.ts';
import {
  WorkspaceCommandAccessError,
  type WorkspaceCommandAuthority,
  type WorkspaceCommandAction,
  type WorkspaceCommandEnvelope,
  type WorkspaceCommandGuard,
  type WorkspaceLeadCreateEnqueue,
} from './workspace-command-types.ts';

type Delegate = WorkspaceCommandAuthority & { close(): void };
function denied(): never {
  throw new WorkspaceCommandAccessError();
}

/** The one registry identity for an installed lead workspace. This closed
 * router adds no permissions: each captured guard belongs to its original
 * edit/create delegate. The runtime owns one command store and SyncWorker. */
export class LeadCommandAuthority implements WorkspaceCommandAuthority {
  readonly edit: Delegate;
  readonly create: Delegate;
  private closed = false;
  constructor(delegates: Readonly<{ edit: Delegate; create: Delegate }>) {
    this.edit = delegates.edit;
    this.create = delegates.create;
    if (!this.edit || !this.create || this.edit === this.create) denied();
    this.assertCurrent();
  }
  assertCurrent = () => {
    if (this.closed) denied();
    this.edit.assertCurrent();
    this.create.assertCurrent();
    if (this.closed) denied();
  };
  close = () => {
    if (this.closed) return;
    this.closed = true;
    try {
      this.edit.close();
    } finally {
      this.create.close();
    }
  };
  private guard(captured: WorkspaceCommandGuard): WorkspaceCommandGuard {
    if (typeof captured !== 'function') denied();
    return () => {
      this.assertCurrent();
      captured();
      this.assertCurrent();
    };
  }
  private forEnvelope(value: WorkspaceCommandEnvelope): Delegate {
    if (
      (value.version === 1 || value.version === 2) &&
      value.origin.kind === 'lead-edit-v1'
    )
      return this.edit;
    if (value.version === 4 && value.origin.kind === 'lead-create-v1')
      return this.create;
    return denied();
  }
  admit(command: Command) {
    this.assertCurrent();
    const copied = decodeOriginal(command);
    const delegate =
      copied.operation === 'lead_edit'
        ? this.edit
        : copied.operation === 'lead_create'
          ? this.create
          : denied();
    const admitted = delegate.admit(copied);
    const origin = decodeOrigin(admitted.origin, copied);
    if (
      (copied.operation === 'lead_edit' && origin.kind !== 'lead-edit-v1') ||
      (copied.operation === 'lead_create' && origin.kind !== 'lead-create-v1')
    )
      denied();
    const assertCurrent = this.guard(admitted.assertCurrent);
    assertCurrent();
    return Object.freeze({ origin, assertCurrent });
  }
  capture(
    action: WorkspaceCommandAction,
    input: WorkspaceCommandEnvelope,
    next?: Entry,
  ) {
    this.assertCurrent();
    const value = decodeEnvelope(input);
    const assertCurrent = this.guard(
      this.forEnvelope(value).capture(action, value, next),
    );
    assertCurrent();
    return assertCurrent;
  }
  captureDraftCompletion(input: WorkspaceCommandEnvelope, next: Entry) {
    this.assertCurrent();
    const value = decodeEnvelope(input);
    const delegate = this.forEnvelope(value);
    if (delegate !== this.edit) return null;
    const captured = delegate.captureDraftCompletion?.(value, next);
    if (!captured) return null;
    const assertCurrent = this.guard(captured);
    assertCurrent();
    return assertCurrent;
  }
  captureDraftHandoff(input: WorkspaceCommandEnvelope) {
    this.assertCurrent();
    const value = decodeEnvelope(input);
    if (this.forEnvelope(value) !== this.edit || !this.edit.captureDraftHandoff)
      denied();
    const handoff = this.edit.captureDraftHandoff(value);
    if (handoff.origin.kind !== 'lead-edit-v1') denied();
    const assertCurrent = this.guard(handoff.assertCurrent);
    assertCurrent();
    return Object.freeze({ ...handoff, assertCurrent });
  }
  captureLeadCreate(input: WorkspaceLeadCreateEnqueue) {
    this.assertCurrent();
    if (!this.create.captureLeadCreate) denied();
    const preparation = this.create.captureLeadCreate(input);
    const origin = decodeOrigin(preparation.origin);
    if (origin.kind !== 'lead-create-v1') denied();
    const prepare = preparation.prepare.bind(preparation);
    const assertCurrent = this.guard(preparation.assertCurrent);
    assertCurrent();
    return Object.freeze({
      origin,
      assertCurrent,
      prepare: (raw: Parameters<typeof prepare>[0]) => {
        assertCurrent();
        const result = prepare(raw);
        assertCurrent();
        return result;
      },
    });
  }
  captureLeadCreateDraftLookup(draftId: string) {
    this.assertCurrent();
    if (!this.create.captureLeadCreateDraftLookup) denied();
    const lookup = this.create.captureLeadCreateDraftLookup(draftId);
    const origin = decodeOrigin(lookup.origin);
    if (origin.kind !== 'lead-create-v1') denied();
    const assertCurrent = this.guard(lookup.assertCurrent);
    assertCurrent();
    return Object.freeze({ origin, assertCurrent });
  }
  captureLeadCreateReceiptDirectory() {
    this.assertCurrent();
    if (!this.create.captureLeadCreateReceiptDirectory) denied();
    const directory = this.create.captureLeadCreateReceiptDirectory();
    const assertCurrent = this.guard(directory.assertCurrent);
    assertCurrent();
    const accepts = directory.accepts.bind(directory);
    return Object.freeze({
      assertCurrent,
      accepts: (value: WorkspaceCommandEnvelope) => {
        assertCurrent();
        const result = accepts(value);
        assertCurrent();
        return result;
      },
      subscribeRetirement: directory.subscribeRetirement.bind(directory),
    });
  }
}
