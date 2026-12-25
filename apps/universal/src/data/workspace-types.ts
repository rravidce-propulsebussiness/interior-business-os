import type { Scope, VerifiedLease } from './outbox.ts';

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type WorkspaceData = { [key: string]: JsonValue };
export type WorkspaceAccess =
  | Readonly<{ kind: 'fixture' }>
  | Readonly<{ kind: 'verified'; getLease: () => VerifiedLease | null }>;

export type WorkspaceOptions = Readonly<{
  scope: Scope;
  // The caller must authenticate/verify this lease. This local gate is not a server authorizer.
  // Fixture access always selects a separate database namespace, even for identical IDs.
  access: WorkspaceAccess;
  now?: () => number;
}>;
export type WorkspaceQuery = Readonly<{
  search?: string;
  limit?: number;
  offset?: number;
  status?: string;
}>;
export type WorkspaceRecord = Readonly<{
  scope: Scope;
  module: string;
  id: string;
  data: WorkspaceData;
  status: string;
  revision: number;
  updatedAt: number;
  confirmation: 'server';
}>;
export type WorkspaceDraft = Readonly<{
  scope: Scope;
  module: string;
  id: string;
  data: WorkspaceData;
  updatedAt: number;
  confirmation: 'local-draft';
}>;
export type WorkspaceChange = Readonly<{
  module: string;
  id: string;
  // Monotonic revision supplied by the authoritative change feed, never a device clock.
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
export interface ScopedWorkspaceStore {
  readonly scope: Scope;
  readonly mode: WorkspaceAccess['kind'];
  list(module: string, options?: WorkspaceQuery): Promise<WorkspaceRecord[]>;
  get(module: string, id: string): Promise<WorkspaceRecord | null>;
  saveDraft(
    module: string,
    id: string,
    data: WorkspaceData,
  ): Promise<WorkspaceDraft>;
  getDraft(module: string, id: string): Promise<WorkspaceDraft | null>;
  listDrafts(
    module: string,
    options?: WorkspaceQuery,
  ): Promise<WorkspaceDraft[]>;
  deleteDraft(module: string, id: string): Promise<void>;
  // Only a verified change-feed adapter should supply a batch. Never call this for a queued command.
  applyChangeBatch(batch: WorkspaceBatch): Promise<void>;
  getCursor(): Promise<string | null>;
  getSettings(): Promise<WorkspaceSettings>;
  setSyncEnabled(enabled: boolean): Promise<void>;
  subscribe(listener: () => void): () => void;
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
  updatedAt: number;
  deleted: 0 | 1;
  json: string;
}>;
export type WorkspaceWrite =
  | Readonly<{ type: 'put'; row: WorkspaceRow }>
  | Readonly<{ type: 'delete-draft'; module: string; id: string }>;
export type WorkspaceCommit = Readonly<{
  writes: readonly WorkspaceWrite[];
  cursor?: Readonly<{ expected: string | null; next: string }>;
  syncEnabled?: boolean;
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
    options: { limit: number; offset: number; status?: string },
  ): Promise<WorkspaceRow[]>;
  getCursor(): Promise<string | null>;
  getSettings(): Promise<WorkspaceSettings>;
  commit(change: WorkspaceCommit, guard: () => void): Promise<void>;
  subscribeExternal?(listener: () => void): () => void;
  retire?(): void;
  close(): Promise<void>;
}
