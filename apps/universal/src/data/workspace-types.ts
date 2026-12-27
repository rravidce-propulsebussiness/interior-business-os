import type { Scope } from './outbox.ts';
import type { Cursor, Domain, ProjectionStore } from './record-store.ts';
import type {
  WorkspaceAuthority,
  WorkspaceAuthorization,
  WorkspaceTarget,
  WorkspaceLeadDraftMetadata,
  WorkspaceProjectGateDraftMetadata,
  WorkspaceProjectSiteReportDraftMetadata,
  WorkspaceLeadCreateDraftMetadata,
} from './workspace-authority.ts';
export type {
  WorkspaceAuthority,
  WorkspaceCapability,
  WorkspaceAction,
  WorkspaceGrantScope,
  WorkspaceTarget,
  WorkspaceLeadDraftMetadata,
  WorkspaceProjectGateDraftMetadata,
  WorkspaceProjectSiteReportDraftMetadata,
  WorkspaceLeadCreateDraftMetadata,
  WorkspaceDraftMetadata,
} from './workspace-authority.ts';

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type WorkspaceData = { [key: string]: JsonValue };
export type WorkspaceAccess =
  | Readonly<{ kind: 'fixture' }>
  | Readonly<{
      kind: 'verified';
      fingerprint: string;
      getAuthority: () => WorkspaceAuthority | null;
    }>;

export type WorkspaceOptions = Readonly<{
  scope: Scope;
  // The caller must authenticate/verify server authority. This local gate is not a server authorizer.
  // Fixture access always selects a separate database namespace, even for identical IDs.
  access: WorkspaceAccess;
  now?: () => number;
}>;
type WorkspaceRowSelection = Readonly<{
  status?: string;
  idPrefix?: string;
  order?: 'asc' | 'desc';
  // Local ID keyset only. This does not authorize a row or advance a server feed cursor.
  // The cursor is exclusive in the selected order.
  after?: string;
}>;
export type WorkspaceQuery = WorkspaceRowSelection &
  Readonly<{
    search?: string;
    limit?: number;
    offset?: number;
  }>;
export type WorkspaceRecord = Readonly<{
  scope: Scope;
  module: string;
  id: string;
  data: WorkspaceData;
  status: string;
  // Legacy fixture/entity revision only. Feed sequence numbers remain decimal strings.
  revision: number | null;
  checkpoint?: Cursor;
  updatedAt: number;
  confirmation: 'server';
}>;
export type WorkspaceDraft = Readonly<{
  scope: Scope;
  module: string;
  id: string;
  data: WorkspaceData;
  revision: number;
  updatedAt: number;
  confirmation: 'local-draft';
}>;
export type WorkspaceDraftState = Readonly<{
  draft: WorkspaceDraft | null;
  // A deleted authorized draft retains its revision. null also hides an
  // inaccessible saved identity; it never authorizes replacing that identity.
  revision: number | null;
}>;
export type WorkspaceChange = Readonly<{
  module: string;
  id: string;
  // Legacy synthetic seed revision. Real feeds use a domain Cursor with a revision string.
  revision: number;
}> &
  (
    | Readonly<{ kind: 'upsert'; data: WorkspaceData; status?: string }>
    | Readonly<{ kind: 'delete' }>
  );
export type WorkspaceBatch = Readonly<{
  scope: Scope;
  expectedCursor: string | null;
  nextCursor: string;
  changes: readonly WorkspaceChange[];
}>;
export type WorkspaceSettings = Readonly<{ syncEnabled: boolean }>;
export interface WorkspaceDraftEditor {
  // Joins the workspace drain immediately; expected revision advances only after a durable commit.
  save(data: WorkspaceData): Promise<WorkspaceDraft>;
  // Explicit user choice to discard this editor's unsaved in-memory recovery state.
  discard(): Promise<void>;
  // Stops new edits. Already accepted edits still drain unless the workspace retires.
  close(): void;
}
// Trusted runtime port only. The adapter must bind a fresh, live command
// admission to the exact read parent; saved metadata never supplies this guard.
export type WorkspaceLeadDraftAdmission = Readonly<{
  readOptions: WorkspaceOptions;
  leadId: string;
  branchId: string | null;
  metadata: WorkspaceLeadDraftMetadata;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
export type WorkspaceDraftAdmissionHandle = Readonly<{
  leadId: string;
  metadata: WorkspaceLeadDraftMetadata;
  assertCurrent(): void;
  close(): void;
}>;
export type WorkspaceProjectGateDraftScopeAdmission = Readonly<{
  readOptions: WorkspaceOptions;
  projectId: string;
  branchId: string | null;
  metadata: WorkspaceProjectGateDraftMetadata;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
export type WorkspaceProjectGateDraftAdmission =
  WorkspaceProjectGateDraftScopeAdmission & Readonly<{ draftId: string }>;
export type WorkspaceProjectGateDraftDirectory = Readonly<{
  /** One bounded local page, never a complete server directory or permission. */
  nextPage(): Promise<Readonly<{ ids: readonly string[]; done: boolean }>>;
  assertCurrent(): void;
  close(): void;
}>;
export type WorkspaceProjectGateDraftHandle = Readonly<{
  draftId: string;
  projectId: string;
  metadata: WorkspaceProjectGateDraftMetadata;
  assertCurrent(): void;
  close(): void;
}>;
export type WorkspaceProjectSiteReportDraftScopeAdmission = Readonly<{
  readOptions: WorkspaceOptions;
  projectId: string;
  branchId: string | null;
  metadata: WorkspaceProjectSiteReportDraftMetadata;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
export type WorkspaceProjectSiteReportDraftAdmission =
  WorkspaceProjectSiteReportDraftScopeAdmission & Readonly<{ draftId: string }>;
export type WorkspaceProjectSiteReportDraftHandle = Readonly<{
  draftId: string;
  projectId: string;
  metadata: WorkspaceProjectSiteReportDraftMetadata;
  assertCurrent(): void;
  close(): void;
}>;
export type WorkspaceLeadCreateDraftAdmission = Readonly<{
  readOptions: WorkspaceOptions;
  draftId: string;
  branchId: null;
  metadata: WorkspaceLeadCreateDraftMetadata;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
export type WorkspaceLeadCreateDraftHandle = Readonly<{
  draftId: string;
  metadata: WorkspaceLeadCreateDraftMetadata;
  assertCurrent(): void;
  close(): void;
}>;
export type WorkspaceLeadCreateDraftDirectoryAdmission = Readonly<{
  readOptions: WorkspaceOptions;
  authorizationEpoch: string;
  catalogEpoch: string;
  enrollmentGeneration: string;
  assertCurrent(): void;
  subscribeRetirement(listener: () => void): () => void;
}>;
export type WorkspaceLeadCreateDraftDirectory =
  WorkspaceProjectGateDraftDirectory;
export type WorkspaceScopedDraftHandle =
  | WorkspaceDraftAdmissionHandle
  | WorkspaceProjectGateDraftHandle
  | WorkspaceProjectSiteReportDraftHandle
  | WorkspaceLeadCreateDraftHandle;
// Local navigation metadata never changes business records or authority.
export type WorkspaceStoreChange = 'navigation-preference';

export interface ScopedWorkspaceStore extends ProjectionStore {
  readonly scope: Scope;
  readonly mode: WorkspaceAccess['kind'];
  // Intrinsic, monotonic classification. Expired edit permission cannot turn
  // an owner with accepted editor work back into a disposable read-only cache.
  readonly hasEverAdmittedEdit: boolean;
  admitLeadDraft(
    admission: WorkspaceLeadDraftAdmission,
  ): WorkspaceDraftAdmissionHandle;
  admitProjectGateDraft(
    admission: WorkspaceProjectGateDraftAdmission,
  ): WorkspaceProjectGateDraftHandle;
  discoverProjectGateDrafts(
    admission: WorkspaceProjectGateDraftScopeAdmission,
  ): WorkspaceProjectGateDraftDirectory;
  admitProjectSiteReportDraft(
    admission: WorkspaceProjectSiteReportDraftAdmission,
  ): WorkspaceProjectSiteReportDraftHandle;
  discoverProjectSiteReportDrafts(
    admission: WorkspaceProjectSiteReportDraftScopeAdmission,
  ): WorkspaceProjectGateDraftDirectory;
  admitLeadCreateDraft(
    admission: WorkspaceLeadCreateDraftAdmission,
  ): WorkspaceLeadCreateDraftHandle;
  discoverLeadCreateDrafts(
    admission: WorkspaceLeadCreateDraftDirectoryAdmission,
  ): WorkspaceLeadCreateDraftDirectory;
  // UI affordance only. Unknown actions deny verified access; omitted target is module preflight.
  // Actual reads/writes independently recheck stored resource scope and current authority.
  can(
    action: string,
    module: string,
    target?: WorkspaceTarget & { id?: string; projection?: string },
  ): boolean;
  list(module: string, options?: WorkspaceQuery): Promise<WorkspaceRecord[]>;
  get(module: string, id: string): Promise<WorkspaceRecord | null>;
  saveDraft(
    module: string,
    id: string,
    data: WorkspaceData,
    expectedRevision: number | null,
  ): Promise<WorkspaceDraft>;
  createDraftEditor(
    module: string,
    id: string,
    expectedRevision: number | null,
  ): WorkspaceDraftEditor;
  getDraft(module: string, id: string): Promise<WorkspaceDraft | null>;
  getDraftState(module: string, id: string): Promise<WorkspaceDraftState>;
  listDrafts(
    module: string,
    options?: WorkspaceQuery,
  ): Promise<WorkspaceDraft[]>;
  deleteDraft(
    module: string,
    id: string,
    expectedRevision: number | null,
  ): Promise<void>;
  // Legacy synthetic seed API only; verified access uses domain projection contracts.
  applyChangeBatch(batch: WorkspaceBatch): Promise<void>;
  getCursor(): Promise<string | null>;
  getSettings(): Promise<WorkspaceSettings>;
  setSyncEnabled(enabled: boolean): Promise<void>;
  subscribe(listener: (change?: WorkspaceStoreChange) => void): () => void;
  isActive(): boolean;
  // Drain accepted writes. Unresolved earlier write failures reject until that same item is saved
  // or explicitly discarded successfully. Caller must stop new edits before starting the drain.
  flush(): Promise<void>;
  // Retirement is immediate; pending transactions check retirement before commit.
  close(): Promise<void>;
}

export type WorkspaceRow = Readonly<{
  kind: 'record' | 'draft';
  module: string;
  id: string;
  status: string;
  revision: number;
  feed?: Cursor;
  authorization?: WorkspaceAuthorization;
  updatedAt: number;
  deleted: 0 | 1;
  json: string;
}>;
export type WorkspaceWrite =
  | Readonly<{ type: 'put'; row: WorkspaceRow }>
  | Readonly<{
      type: 'draft';
      row: WorkspaceRow;
      expectedRevision: number | null;
    }>;
export type WorkspaceProjection = Readonly<{
  cursor: Cursor | null;
  rows: readonly WorkspaceRow[];
}>;
export type WorkspaceProjectionCommit =
  | Readonly<{
      kind: 'snapshot' | 'delta';
      domain: Domain;
      expected: Cursor | null;
      next: Cursor;
      rows: readonly WorkspaceRow[];
      deleteIds: readonly string[];
      updatedAt: number;
      authorization?: WorkspaceAuthorization;
    }>
  | Readonly<{ kind: 'invalidate'; domain: Domain; expected: Cursor | null }>;
export type WorkspaceCommit = Readonly<{
  writes: readonly WorkspaceWrite[];
  // Full retained images must still match inside the write transaction. These
  // assertions bind a command's submitted draft and a completion handoff.
  assertRows?: readonly WorkspaceRow[];
  // A legitimate receipt must survive an ineligible or changed draft. This
  // optional write is omitted on mismatch; it never resets an input barrier.
  completeDraft?: Readonly<{
    expected: WorkspaceRow;
    row: WorkspaceRow;
    eligible(): boolean;
  }>;
  cursor?: Readonly<{ expected: string | null; next: string }>;
  syncEnabled?: boolean;
  projection?: WorkspaceProjectionCommit;
}>;
export interface WorkspacePersistence {
  get(
    kind: WorkspaceRow['kind'],
    module: string,
    id: string,
  ): Promise<WorkspaceRow | null>;
  list(
    kind: WorkspaceRow['kind'],
    module: string,
    options: WorkspaceRowSelection & { limit: number; offset: number },
  ): Promise<WorkspaceRow[]>;
  getCursor(): Promise<string | null>;
  getProjection(domain: Domain): Promise<WorkspaceProjection>;
  getDomainCursor(domain: Domain): Promise<Cursor | null>;
  getSettings(): Promise<WorkspaceSettings>;
  commit(change: WorkspaceCommit, guard: () => void): Promise<void>;
  subscribeExternal?(listener: () => void): () => void;
  retire?(revoked?: boolean): void;
  // Erase-only maintenance after retirement; cannot authorize business mutations.
  revoke(guardRetired: () => void): Promise<void>;
  close(): Promise<void>;
}
