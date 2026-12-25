import type { Command, Entry, ExactReceipt } from './outbox.ts';
import type {
  WorkspaceOptions,
  WorkspacePersistence,
} from './workspace-types.ts';

/** Original admission metadata is retained with the immutable command. It is
 * correlation data, never a persisted permission or an offline reopening key. */
export type WorkspaceCommandOrigin = Readonly<{
  kind: 'lead-edit-v1';
  readFingerprint: string;
  editFingerprint: string;
  enrollmentGeneration: string;
  leadId: string;
  branchId: string | null;
  baseVersion: number;
}>;
export type WorkspaceCommandEnvelope = Readonly<{
  version: 1;
  entry: Entry;
  origin: WorkspaceCommandOrigin;
}>;
export type WorkspaceCommandAction =
  'read' | 'dispatch' | 'hold' | 'confirm' | 'cancel' | 'retry';
export type WorkspaceCommandGuard = () => void;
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
}

/** Private port installed by the existing workspace engine. Accepted command
 * writes join its serialized queue, failure barrier and flush; persistence is
 * the same SQLite/SQLCipher or encrypted IndexedDB instance used by the UI. */
export interface WorkspaceCommandPort {
  readonly options: WorkspaceOptions;
  readonly persistence: WorkspacePersistence;
  isActive(): boolean;
  noteEditingAdmitted(): void;
  read<T>(
    operation: () => Promise<T>,
    finalGuard?: WorkspaceCommandGuard,
  ): Promise<T>;
  write<T>(
    identity: string,
    operation: (guard: WorkspaceCommandGuard) => Promise<T>,
    extraGuard?: WorkspaceCommandGuard,
  ): Promise<T>;
  /** Join the existing drain/failure barrier before async preparation. This
   * never advances the write tail; prepared work may subsequently call write. */
  track<T>(identity: string, preparation: Promise<T>): Promise<T>;
}
export interface WorkspaceCommandStore {
  isActive(): boolean;
  get(id: string): Promise<Entry | null>;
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
  /** Read one bounded page through current command/recovery capabilities.
   * true restarts at the beginning of this serialized read. Continuation stays
   * private, is reset by close/reopen, and is never a feed cursor. */
  inspectNext(
    restart?: boolean,
  ): Promise<Readonly<{ entries: readonly Entry[]; done: boolean }>>;
}

export class WorkspaceCommandAccessError extends Error {
  constructor() {
    super('Current command or receipt authority is unavailable');
    this.name = 'WorkspaceCommandAccessError';
  }
}
