import {
  shouldApplyWorkspaceRow,
  assertWorkspaceOptions,
} from './workspace-core.ts';
import type {
  WorkspaceOptions,
  WorkspacePersistence,
  WorkspaceRow,
} from './workspace-types.ts';

type SqlValue = string | number | null;
export interface WorkspaceSqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: SqlValue[]): Promise<void>;
  get<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  all<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
}
export interface WorkspaceSqlDriver extends WorkspaceSqlExecutor {
  transaction<T>(work: (tx: WorkspaceSqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
type SqlRow = {
  kind: WorkspaceRow['kind'];
  module: string;
  id: string;
  status: string;
  revision: number;
  updated_at: number;
  deleted: 0 | 1;
  json: string;
};
const schema = `
CREATE TABLE IF NOT EXISTS v3_workspace_rows (
  namespace TEXT NOT NULL,
  user_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('record', 'draft')),
  module TEXT NOT NULL,
  id TEXT NOT NULL,
  status TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  deleted INTEGER NOT NULL CHECK (deleted IN (0, 1)),
  json TEXT NOT NULL,
  PRIMARY KEY (namespace, user_id, organization_id, kind, module, id)
);
CREATE INDEX IF NOT EXISTS v3_workspace_module_page ON v3_workspace_rows
  (namespace, user_id, organization_id, kind, module, deleted, id);
CREATE INDEX IF NOT EXISTS v3_workspace_status_page ON v3_workspace_rows
  (namespace, user_id, organization_id, kind, module, deleted, status, id);
CREATE TABLE IF NOT EXISTS v3_workspace_meta (
  namespace TEXT NOT NULL,
  user_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (namespace, user_id, organization_id, key)
);
`;
function decode(row: SqlRow): WorkspaceRow {
  return {
    kind: row.kind,
    module: row.module,
    id: row.id,
    status: row.status,
    revision: row.revision,
    updatedAt: row.updated_at,
    deleted: row.deleted,
    json: row.json,
  };
}

// Encryption is the native opener's responsibility. Node tests use this driver only with synthetic data.
export async function createSqliteWorkspacePersistence(
  db: WorkspaceSqlDriver,
  options: WorkspaceOptions,
): Promise<WorkspacePersistence> {
  assertWorkspaceOptions(options);
  const scoped: SqlValue[] = [
    options.access.kind,
    options.scope.userId,
    options.scope.organizationId,
  ];
  const predicate = 'namespace = ? AND user_id = ? AND organization_id = ?';
  await db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const version = await db.get<{ user_version: number }>('PRAGMA user_version');
  if ((version?.user_version ?? 0) > 1)
    throw new Error('Workspace database requires a newer app');
  await db.transaction(async (tx) => {
    await tx.exec(schema);
    await tx.exec('PRAGMA user_version = 1;');
  });
  async function get(
    executor: WorkspaceSqlExecutor,
    kind: WorkspaceRow['kind'],
    module: string,
    id: string,
  ): Promise<WorkspaceRow | null> {
    const row = await executor.get<SqlRow>(
      `SELECT kind, module, id, status, revision, updated_at, deleted, json
      FROM v3_workspace_rows WHERE ${predicate} AND kind = ? AND module = ? AND id = ?`,
      ...scoped,
      kind,
      module,
      id,
    );
    return row ? decode(row) : null;
  }
  async function meta(
    executor: WorkspaceSqlExecutor,
    key: string,
  ): Promise<string | null> {
    return (
      (
        await executor.get<{ value: string }>(
          `SELECT value FROM v3_workspace_meta WHERE ${predicate} AND key = ?`,
          ...scoped,
          key,
        )
      )?.value ?? null
    );
  }
  async function setMeta(
    executor: WorkspaceSqlExecutor,
    key: string,
    value: string,
  ): Promise<void> {
    await executor.run(
      `INSERT INTO v3_workspace_meta (namespace, user_id, organization_id, key, value)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(namespace, user_id, organization_id, key) DO UPDATE SET value = excluded.value`,
      ...scoped,
      key,
      value,
    );
  }
  return {
    get: (kind, module, id) => get(db, kind, module, id),
    async list(kind, module, query) {
      const filter = query.status === undefined ? '' : ' AND status = ?';
      const params = query.status === undefined ? [] : [query.status];
      const rows = await db.all<SqlRow>(
        `SELECT kind, module, id, status, revision, updated_at, deleted, json
        FROM v3_workspace_rows WHERE ${predicate} AND kind = ? AND module = ? AND deleted = 0${filter}
        ORDER BY id LIMIT ? OFFSET ?`,
        ...scoped,
        kind,
        module,
        ...params,
        query.limit,
        query.offset,
      );
      return rows.map(decode);
    },
    getCursor: () => meta(db, 'cursor'),
    async getSettings() {
      return { syncEnabled: (await meta(db, 'sync_enabled')) === 'true' };
    },
    async commit(change, guard) {
      await db.transaction(async (tx) => {
        guard();
        if (
          change.cursor &&
          (await meta(tx, 'cursor')) !== change.cursor.expected
        ) {
          throw new Error(
            'Stale synchronization cursor; reload before applying changes',
          );
        }
        for (const write of change.writes) {
          guard();
          if (write.type === 'delete-draft') {
            await tx.run(
              `DELETE FROM v3_workspace_rows WHERE ${predicate} AND kind = 'draft' AND module = ? AND id = ?`,
              ...scoped,
              write.module,
              write.id,
            );
            continue;
          }
          const row = write.row;
          const before = await get(tx, row.kind, row.module, row.id);
          if (!shouldApplyWorkspaceRow(before, row)) continue;
          await tx.run(
            `INSERT INTO v3_workspace_rows
            (namespace, user_id, organization_id, kind, module, id, status, revision, updated_at, deleted, json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(namespace, user_id, organization_id, kind, module, id) DO UPDATE SET
              status = excluded.status, revision = excluded.revision, updated_at = excluded.updated_at,
              deleted = excluded.deleted, json = excluded.json`,
            ...scoped,
            row.kind,
            row.module,
            row.id,
            row.status,
            row.revision,
            row.updatedAt,
            row.deleted,
            row.json,
          );
        }
        if (change.cursor) await setMeta(tx, 'cursor', change.cursor.next);
        if (change.syncEnabled !== undefined)
          await setMeta(tx, 'sync_enabled', String(change.syncEnabled));
        guard();
      });
    },
    close: () => db.close(),
  };
}
