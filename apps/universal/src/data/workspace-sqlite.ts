import {
  shouldApplyWorkspaceRow,
  assertWorkspaceOptions,
} from './workspace-core.ts';
import {
  assertDomain,
  domainForModule,
  domainModules,
  validateCursor,
} from './record-store.ts';
import type { Cursor, Domain } from './record-store.ts';
import { assertDraftCommit, planProjection } from './workspace-projection.ts';
import type {
  WorkspaceOptions,
  WorkspacePersistence,
  WorkspaceProjection,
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
  transaction<T>(
    work: (tx: WorkspaceSqlExecutor) => Promise<T>,
    guard?: () => void,
  ): Promise<T>;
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
  feed_generation: string | null;
  feed_revision: string | null;
};
const columns =
  'kind, module, id, status, revision, updated_at, deleted, json, feed_generation, feed_revision';
const schema = `
CREATE TABLE IF NOT EXISTS v3_workspace_rows (
  namespace TEXT NOT NULL, user_id TEXT NOT NULL, organization_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('record', 'draft')), module TEXT NOT NULL, id TEXT NOT NULL,
  status TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0), deleted INTEGER NOT NULL CHECK (deleted IN (0, 1)),
  json TEXT NOT NULL, feed_generation TEXT, feed_revision TEXT,
  PRIMARY KEY (namespace, user_id, organization_id, kind, module, id)
);
CREATE INDEX IF NOT EXISTS v3_workspace_module_page ON v3_workspace_rows
  (namespace, user_id, organization_id, kind, module, deleted, id);
CREATE INDEX IF NOT EXISTS v3_workspace_status_page ON v3_workspace_rows
  (namespace, user_id, organization_id, kind, module, deleted, status, id);
CREATE TABLE IF NOT EXISTS v3_workspace_meta (
  namespace TEXT NOT NULL, user_id TEXT NOT NULL, organization_id TEXT NOT NULL,
  key TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY (namespace, user_id, organization_id, key)
);
`;
function decode(row: SqlRow): WorkspaceRow {
  const feed =
    row.feed_generation === null && row.feed_revision === null
      ? undefined
      : { generation: row.feed_generation!, revision: row.feed_revision! };
  if (feed) validateCursor(feed);
  return {
    kind: row.kind,
    module: row.module,
    id: row.id,
    status: row.status,
    revision: row.revision,
    updatedAt: row.updated_at,
    deleted: row.deleted,
    json: row.json,
    ...(feed ? { feed } : {}),
  };
}
function decodeCursor(value: string | null): Cursor | null {
  if (value === null) return null;
  const cursor = JSON.parse(value) as Cursor;
  validateCursor(cursor);
  return cursor;
}

// Encryption belongs to the native opener. Node tests use synthetic data only.
export async function createSqliteWorkspacePersistence(
  db: WorkspaceSqlDriver,
  options: WorkspaceOptions,
): Promise<WorkspacePersistence> {
  options = {
    ...options,
    scope: Object.freeze({ ...options.scope }),
    access: Object.freeze({ ...options.access }),
  };
  assertWorkspaceOptions(options);
  let retired = false;
  const openGuard = () => {
    if (retired) throw new Error('Workspace scope is closed');
    assertWorkspaceOptions(options);
  };
  const scoped: SqlValue[] = [
    options.access.kind,
    options.scope.userId,
    options.scope.organizationId,
  ];
  const predicate = 'namespace = ? AND user_id = ? AND organization_id = ?';
  await db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const version = await db.get<{ user_version: number }>('PRAGMA user_version');
  if ((version?.user_version ?? 0) > 2)
    throw new Error('Workspace database requires a newer app');
  await db.transaction(async (tx) => {
    openGuard();
    await tx.exec(schema);
    const existing = new Set(
      (
        await tx.all<{ name: string }>('PRAGMA table_info(v3_workspace_rows)')
      ).map((row) => row.name),
    );
    for (const column of ['feed_generation', 'feed_revision']) {
      openGuard();
      if (!existing.has(column))
        await tx.exec(
          `ALTER TABLE v3_workspace_rows ADD COLUMN ${column} TEXT`,
        );
    }
    // v1 drafts were unversioned. Promote existing data atomically before exposing the CAS API.
    await tx.run(
      `UPDATE v3_workspace_rows SET revision = 1 WHERE ${predicate} AND kind = 'draft' AND revision = 0`,
      ...scoped,
    );
    await tx.exec('PRAGMA user_version = 2;');
    openGuard();
  }, openGuard);

  async function get(
    executor: WorkspaceSqlExecutor,
    kind: WorkspaceRow['kind'],
    module: string,
    id: string,
  ): Promise<WorkspaceRow | null> {
    const row = await executor.get<SqlRow>(
      `SELECT ${columns} FROM v3_workspace_rows WHERE ${predicate} AND kind = ? AND module = ? AND id = ?`,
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
  async function projection(
    executor: WorkspaceSqlExecutor,
    domain: Domain,
  ): Promise<WorkspaceProjection> {
    assertDomain(domain);
    const cursor = decodeCursor(await meta(executor, 'feed:' + domain));
    const rows = await executor.all<SqlRow>(
      `SELECT ${columns} FROM v3_workspace_rows WHERE ${predicate} AND kind = 'record' AND module = ? ORDER BY id`,
      ...scoped,
      domainModules[domain],
    );
    return { cursor, rows: rows.map(decode) };
  }
  async function put(
    executor: WorkspaceSqlExecutor,
    row: WorkspaceRow,
  ): Promise<void> {
    await executor.run(
      `INSERT INTO v3_workspace_rows
      (namespace, user_id, organization_id, kind, module, id, status, revision, updated_at, deleted, json, feed_generation, feed_revision)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(namespace, user_id, organization_id, kind, module, id) DO UPDATE SET
        status = excluded.status, revision = excluded.revision, updated_at = excluded.updated_at,
        deleted = excluded.deleted, json = excluded.json, feed_generation = excluded.feed_generation, feed_revision = excluded.feed_revision`,
      ...scoped,
      row.kind,
      row.module,
      row.id,
      row.status,
      row.revision,
      row.updatedAt,
      row.deleted,
      row.json,
      row.feed?.generation ?? null,
      row.feed?.revision ?? null,
    );
  }
  return {
    get: (kind, module, id) => get(db, kind, module, id),
    async list(kind, module, query) {
      const filter =
        (query.status === undefined ? '' : ' AND status = ?') +
        (query.after === undefined ? '' : ' AND id > ?');
      const params: SqlValue[] = [
        ...(query.status === undefined ? [] : [query.status]),
        ...(query.after === undefined ? [] : [query.after]),
      ];
      const rows = await db.all<SqlRow>(
        `SELECT ${columns} FROM v3_workspace_rows WHERE ${predicate} AND kind = ? AND module = ? AND deleted = 0${filter} ORDER BY id LIMIT ? OFFSET ?`,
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
    getDomainCursor: async (domain) => {
      assertDomain(domain);
      return decodeCursor(await meta(db, 'feed:' + domain));
    },
    getProjection: (domain) =>
      db.transaction((tx) => projection(tx, domain), openGuard),
    async getSettings() {
      return { syncEnabled: (await meta(db, 'sync_enabled')) === 'true' };
    },
    async commit(change, guard) {
      await db.transaction(async (tx) => {
        guard();
        if (
          change.cursor &&
          (await meta(tx, 'cursor')) !== change.cursor.expected
        )
          throw new Error(
            'Stale synchronization cursor; reload before applying changes',
          );
        for (const write of change.writes) {
          guard();
          const row = write.row;
          const before = await get(tx, row.kind, row.module, row.id);
          if (write.type === 'draft') assertDraftCommit(before, write);
          else {
            const domain = domainForModule(row.module);
            if (
              row.kind === 'record' &&
              domain &&
              (await meta(tx, 'feed:' + domain)) !== null
            )
              throw new Error(
                'Domain projections require the feed checkpoint transaction',
              );
            if (!shouldApplyWorkspaceRow(before, row)) continue;
          }
          guard();
          await put(tx, row);
        }
        if (change.projection) {
          const update = change.projection;
          const current = await projection(tx, update.domain);
          guard();
          const rows = planProjection(current, update);
          if (update.kind === 'invalidate') {
            await tx.run(
              `DELETE FROM v3_workspace_rows WHERE ${predicate} AND kind = 'record' AND module = ?`,
              ...scoped,
              domainModules[update.domain],
            );
            await tx.run(
              `DELETE FROM v3_workspace_meta WHERE ${predicate} AND key = ?`,
              ...scoped,
              'feed:' + update.domain,
            );
          } else {
            for (const row of rows) {
              guard();
              await put(tx, row);
            }
            guard();
            await setMeta(
              tx,
              'feed:' + update.domain,
              JSON.stringify(update.next),
            );
          }
        }
        if (change.cursor) await setMeta(tx, 'cursor', change.cursor.next);
        if (change.syncEnabled !== undefined)
          await setMeta(tx, 'sync_enabled', String(change.syncEnabled));
        guard();
      }, guard);
    },
    retire() {
      retired = true;
    },
    async revoke(guardRetired) {
      if (!retired) throw new Error('Revocation cleanup requires retirement');
      await db.transaction(async (tx) => {
        guardRetired();
        await tx.run(
          `DELETE FROM v3_workspace_rows WHERE ${predicate} AND kind = 'record'`,
          ...scoped,
        );
        await tx.run(
          `DELETE FROM v3_workspace_meta WHERE ${predicate} AND (key = 'cursor' OR key LIKE 'feed:%')`,
          ...scoped,
        );
        await setMeta(tx, 'sync_enabled', 'false');
        guardRetired();
      }, guardRetired);
    },
    close: () => db.close(),
  };
}
