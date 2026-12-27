import type { Command, Entry, ExactReceipt } from './outbox.ts';
import type { WorkspaceAuthorization } from './workspace-authority.ts';
import type {
  WorkspaceData,
  WorkspaceOptions,
  WorkspacePersistence,
  WorkspaceRow,
} from './workspace-types.ts';

/** Original admission metadata is retained with the immutable command. It is
 * correlation data, never a persisted permission or an offline reopening key. */
export type WorkspaceLeadCommandOrigin = Readonly<{
  kind: 'lead-edit-v1';
  readFingerprint: string;
  editFingerprint: string;
  enrollmentGeneration: string;
  leadId: string;
  branchId: string | null;
  baseVersion: number;
}>;
export type WorkspaceProjectGateCommandOrigin = Readonly<{
  kind: 'project-gate-v1';
  readFingerprint: string;
  authorityFingerprint: string;
  authorizationEpoch: string;
  enrollmentGeneration: string;
  projectId: string;
  branchId: string | null;
  projectIncarnation: string;
  draftId: string;
}>;
export type WorkspaceProjectSiteReportCommandOrigin = Readonly<{
  kind: 'project-site-report-v1';
  readFingerprint: string;
  authorityFingerprint: string;
  authorizationEpoch: string;
  enrollmentGeneration: string;
  projectId: string;
  branchId: string | null;
  projectIncarnation: string;
  draftId: string;
  reportContext: string;
}>;
export type WorkspaceLeadCreateCommandOrigin = Readonly<{
  kind: 'lead-create-v1';
  draftId: string;
  branchId: null;
  readFingerprint: string;
  authorityFingerprint: string;
  authorizationEpoch: string;
  catalogEpoch: string;
  enrollmentGeneration: string;
}>;
export type WorkspaceCommandOrigin =
  | WorkspaceLeadCommandOrigin
  | WorkspaceProjectGateCommandOrigin
  | WorkspaceProjectSiteReportCommandOrigin
  | WorkspaceLeadCreateCommandOrigin;
type WorkspaceLeadCommandEnvelopeBody = Readonly<{
  entry: Entry;
  origin: WorkspaceLeadCommandOrigin;
}>;
/** Local correlation only. The exact persisted draft image is asserted in
 * the enqueue transaction before this immutable link may be retained. */
export type WorkspaceSubmittedDraft = Readonly<{ revision: number }>;
export type WorkspaceLeadCommandEnvelope = WorkspaceLeadCommandEnvelopeBody &
  (
    | Readonly<{ version: 1 }>
    | Readonly<{
        version: 2;
        submittedDraft: WorkspaceSubmittedDraft | null;
      }>
  );
export type WorkspaceProjectGateCommandEnvelope = Readonly<{
  version: 3;
  entry: Entry;
  origin: WorkspaceProjectGateCommandOrigin;
  submittedDraft: WorkspaceSubmittedDraft;
}>;
export type WorkspaceLeadCreateCommandEnvelope = Readonly<{
  version: 4;
  entry: Entry;
  origin: WorkspaceLeadCreateCommandOrigin;
  submittedDraft: WorkspaceSubmittedDraft;
}>;
export type WorkspaceProjectSiteReportCommandEnvelope = Readonly<{
  version: 5;
  entry: Entry;
  origin: WorkspaceProjectSiteReportCommandOrigin;
  submittedDraft: WorkspaceSubmittedDraft;
}>;
export type WorkspaceCommandEnvelope =
  | WorkspaceLeadCommandEnvelope
  | WorkspaceProjectGateCommandEnvelope
  | WorkspaceProjectSiteReportCommandEnvelope
  | WorkspaceLeadCreateCommandEnvelope;
export type WorkspaceLeadCreateEnqueue = Readonly<{
  draftId: string;
  submissionId: string;
  expectedRevision: number;
}>;
export type WorkspaceLeadCreatePreparation = Readonly<{
  origin: WorkspaceLeadCreateCommandOrigin;
  prepare(raw: WorkspaceData): Command;
  assertCurrent: WorkspaceCommandGuard;
}>;
export type WorkspaceLeadCreateReceiptDirectory = Readonly<{
  nextPage(): Promise<
    Readonly<{
      ids: readonly Readonly<{ draftId: string; submissionId: string }>[];
      done: boolean;
    }>
  >;
  assertCurrent(): void;
  close(): void;
}>;
export type WorkspaceCommandAction =
  'read' | 'dispatch' | 'hold' | 'confirm' | 'cancel' | 'retry';
export type WorkspaceCommandGuard = () => void;
export type WorkspaceCommandDraftHandoff = Readonly<{
  origin: WorkspaceLeadCommandOrigin;
  fields: WorkspaceData;
  assertCurrent: WorkspaceCommandGuard;
}>;
export interface WorkspaceCommandAuthority {
  /** Parent read/session lifetime only; this grants no operation by itself. */
  assertCurrent(): void;
  /** Capture the exact live command grant before joining the durable queue. */
  admit(command: Command): Readonly<{
    origin: WorkspaceCommandOrigin;
    assertCurrent: WorkspaceCommandGuard;
  }>;
  /** The returned guard must keep its captured grant, including on renewal.
   * next is supplied for state transitions; confirmation must check its receipt. */
  capture(
    action: WorkspaceCommandAction,
    envelope: WorkspaceCommandEnvelope,
    next?: Entry,
  ): WorkspaceCommandGuard;
  /** Optional erase-only completion of the exact linked submitted draft.
   * Absence/null denies completion without invalidating a legitimate receipt. */
  captureDraftCompletion?(
    envelope: WorkspaceCommandEnvelope,
    confirmed: Entry,
  ): WorkspaceCommandGuard | null;
  /** A fresh command-purpose grant, never the old original or receipt-only
   * grant, supplies the next baseline. No old raw draft leaves this boundary. */
  captureDraftHandoff?(
    envelope: WorkspaceCommandEnvelope,
  ): WorkspaceCommandDraftHandoff;
  /** Exact gate capture discovery only. It reveals no original and grants no
   * dispatch; a separate explicit submission registration remains required. */
  captureDraftLookup?(draftId: string): Readonly<{
    origin: WorkspaceProjectGateCommandOrigin;
    assertCurrent: WorkspaceCommandGuard;
  }>;
  captureSiteReportDraftLookup?(draftId: string): Readonly<{
    origin: WorkspaceProjectSiteReportCommandOrigin;
    assertCurrent: WorkspaceCommandGuard;
  }>;
  /** Exact capture preparation only; immutable catalog/authority is captured
   * before waiting for the shared write queue. Retained commands are not mapped. */
  captureLeadCreate?(
    input: WorkspaceLeadCreateEnqueue,
  ): WorkspaceLeadCreatePreparation;
  captureLeadCreateDraftLookup?(draftId: string): Readonly<{
    origin: WorkspaceLeadCreateCommandOrigin;
    assertCurrent: WorkspaceCommandGuard;
  }>;
  /** Explicit metadata-only historical receipt directory; no raw/body access. */
  captureLeadCreateReceiptDirectory?(): Readonly<{
    assertCurrent: WorkspaceCommandGuard;
    accepts(envelope: WorkspaceCommandEnvelope): boolean;
    subscribeRetirement(listener: () => void): () => void;
  }>;
}

export type WorkspaceCompletedDraftSeed = Readonly<{
  expected: WorkspaceRow;
  confirmation: WorkspaceRow;
  freshAuthorization: WorkspaceAuthorization;
  fields: WorkspaceData;
}>;

/** Private port installed by the existing workspace engine. Accepted command
 * writes join its serialized queue, failure barrier and flush; persistence is
 * the same SQLite/SQLCipher or encrypted IndexedDB instance used by the UI. */
export interface WorkspaceCommandPort {
  readonly options: WorkspaceOptions;
  readonly persistence: WorkspacePersistence;
  isActive(): boolean;
  noteEditingAdmitted(): void;
  /** Captures accepted target input, including pending/failed editor work.
   * It is a completion eligibility predicate, never a way to clear a barrier. */
  captureDraftInput(leadId: string): () => boolean;
  /** Joins the existing write queue itself; callers must not nest it inside
   * port.write. Core rechecks the exact live draft overlay and physical CAS. */
  seedCompletedDraft(
    input: WorkspaceCompletedDraftSeed,
    guard: WorkspaceCommandGuard,
  ): Promise<void>;
  read<T>(
    operation: () => Promise<T>,
    finalGuard?: WorkspaceCommandGuard,
  ): Promise<T>;
  write<T>(
    identity: string,
    operation: (guard: WorkspaceCommandGuard) => Promise<T>,
    extraGuard?: WorkspaceCommandGuard,
    // Private classification of this attempt's pre-commit intake validation.
    // It may omit a new failure; it must never clear an older failed identity.
    nonDurableValidation?: (error: unknown) => boolean,
  ): Promise<T>;
  /** Join the existing drain/failure barrier before async preparation. This
   * never advances the write tail; prepared work may subsequently call write. */
  track<T>(identity: string, preparation: Promise<T>): Promise<T>;
  /** A derived fresh-baseline attempt joins the same drain, then releases
   * only its own uniquely named settled system failure. Raw editor and
   * immutable-command failure identities are never cleared through this port. */
  trackDraftCompletion<T>(leadId: string, preparation: Promise<T>): Promise<T>;
}
export interface WorkspaceCommandStore {
  isActive(): boolean;
  get(id: string): Promise<Entry | null>;
  submissionForDraft(
    draftId: string,
    guard?: WorkspaceCommandGuard,
  ): Promise<string | null>;
  submissionForCreateDraft(
    draftId: string,
    guard?: WorkspaceCommandGuard,
  ): Promise<string | null>;
  submissionForSiteReportDraft(
    draftId: string,
    guard?: WorkspaceCommandGuard,
  ): Promise<string | null>;
  enqueueLeadCreate(
    input: WorkspaceLeadCreateEnqueue,
    guard?: WorkspaceCommandGuard,
  ): Promise<Entry>;
  discoverLeadCreateReceipts(): WorkspaceLeadCreateReceiptDirectory;
  enqueue(command: Command, guard?: WorkspaceCommandGuard): Promise<Entry>;
  /** One bounded private ID page per call. The next call resumes its scan;
   * only a currently authorized candidate can leave this boundary. */
  next(now: number): Promise<Entry | null>;
  claim(id: string, now: number, guard?: WorkspaceCommandGuard): Promise<Entry>;
  hold(
    id: string,
    attempt: number,
    guard?: WorkspaceCommandGuard,
  ): Promise<Entry>;
  retryProvenUncommitted(
    id: string,
    attempt: number,
    now: number,
    guard?: WorkspaceCommandGuard,
  ): Promise<Entry>;
  cancel(id: string, guard?: WorkspaceCommandGuard): Promise<Entry>;
  confirm(receipt: ExactReceipt, guard?: WorkspaceCommandGuard): Promise<Entry>;
  /** Explicit fresh-baseline handoff. false means no completion marker.
   * Invalid or unauthorized markers fail closed; no historical body returns. */
  beginDraftAfterConfirmation(
    leadId: string,
    guard?: WorkspaceCommandGuard,
  ): Promise<boolean>;
  /** Read one bounded page through current command/recovery capabilities.
   * true restarts at the beginning of this serialized read. Continuation stays
   * private, is reset by close/reopen, and is never a feed cursor. */
  inspectNext(
    restart?: boolean,
    operation?: 'gate_add' | 'site_report',
  ): Promise<Readonly<{ entries: readonly Entry[]; done: boolean }>>;
}

export class WorkspaceCommandAccessError extends Error {
  constructor() {
    super('Current command or receipt authority is unavailable');
    this.name = 'WorkspaceCommandAccessError';
  }
}
export class WorkspaceCommandValidationError extends Error {
  constructor() {
    super(
      'Complete and review the lead intake fields before creating a submission',
    );
    this.name = 'WorkspaceCommandValidationError';
  }
}
