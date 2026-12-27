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
import {
  assertDraftCompletion,
  assertWorkspaceRowImage,
  draftCompletionEligible,
  sameWorkspaceRowImage,
  WorkspaceDraftCompletionSuppressed,
} from './workspace-draft-completion.ts';
import { PROJECT_GATE_DRAFT_MODULE } from './project-gate-draft-data.ts';
import { PROJECT_SITE_REPORT_DRAFT_MODULE } from './project-site-report-draft-data.ts';
import { LEAD_CREATE_DRAFT_MODULE } from './lead-create-draft-data.ts';
import {
  createWorkspaceAuthorityBoundary,
  nextAuthorityBinding,
  storedWorkspaceAuthorization,
  validateAuthorityBinding,
  WorkspaceAuthorityChangedError,
} from './workspace-authority.ts';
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
  authorization_json: string | null;
};
const columns =
  'kind, module, id, status, revision, updated_at, deleted, json, feed_generation, feed_revision, authorization_json';
const schema = `
CREATE TABLE IF NOT EXISTS v3_workspace_rows (
  namespace TEXT NOT NULL, user_id TEXT NOT NULL, organization_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('record', 'draft')), module TEXT NOT NULL, id TEXT NOT NULL,
  status TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0), deleted INTEGER NOT NULL CHECK (deleted IN (0, 1)),
  json TEXT NOT NULL, feed_generation TEXT, feed_revision TEXT, authorization_json TEXT,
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
  const authorization = storedWorkspaceAuthorization(
    row.authorization_json ? JSON.parse(row.authorization_json) : null,
  );
  if (
    authorization?.edit &&
    (row.kind !== 'draft' ||
      row.feed_generation !== null ||
      row.feed_revision !== null ||
      row.module !==
        (authorization.edit.kind === 'lead-edit-v1'
          ? 'leads'
          : authorization.edit.kind === 'lead-create-v1'
            ? LEAD_CREATE_DRAFT_MODULE
            : authorization.edit.kind === 'project-site-report-v1'
              ? PROJECT_SITE_REPORT_DRAFT_MODULE
              : PROJECT_GATE_DRAFT_MODULE))
  )
    throw new Error('Invalid scoped draft metadata');
  if (
    authorization?.submission &&
    (authorization.submission.id === row.id ||
      row.revision <= authorization.submission.revision)
  )
    throw new Error('Invalid gate draft submission correlation');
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
    ...(authorization ? { authorization } : {}),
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
  const authority = createWorkspaceAuthorityBoundary(options);
  let activation: string | null = null;
  let retired = false;
  const openGuard = () => {
    if (retired) throw new Error('Workspace scope is closed');
    authority.assertCurrent();
  };
  const scoped: SqlValue[] = [
    options.access.kind,
    options.scope.userId,
    options.scope.organizationId,
  ];
  const predicate = 'namespace = ? AND user_id = ? AND organization_id = ?';
  openGuard();
  await db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  openGuard();
  const version = await db.get<{ user_version: number }>('PRAGMA user_version');
  if ((version?.user_version ?? 0) > 3)
    throw new Error('Workspace database requires a newer app');
  await db.transaction(async (tx) => {
    openGuard();
    await tx.exec(schema);
    const existing = new Set(
      (
        await tx.all<{ name: string }>('PRAGMA table_info(v3_workspace_rows)')
      ).map((row) => row.name),
    );
    for (const column of [
      'feed_generation',
      'feed_revision',
      'authorization_json',
    ]) {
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
    if (authority.binding) {
      const stored = validateAuthorityBinding(
        JSON.parse((await meta(tx, 'authority_binding')) ?? 'null'),
      );
      const admitted = nextAuthorityBinding(stored, authority.binding);
      activation = admitted.activation;
      if (
        stored?.fingerprint !== authority.binding.fingerprint ||
        stored?.revoked
      ) {
        await clearConfirmed(tx);
        await setMeta(tx, 'sync_enabled', 'false');
      }
      await setMeta(tx, 'authority_binding', JSON.stringify(admitted));
    }
    await tx.exec('PRAGMA user_version = 3;');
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
  async function clearConfirmed(executor: WorkspaceSqlExecutor): Promise<void> {
    await executor.run(
      `DELETE FROM v3_workspace_rows WHERE ${predicate} AND kind = 'record'`,
      ...scoped,
    );
    await executor.run(
      `DELETE FROM v3_workspace_meta WHERE ${predicate} AND (key = 'cursor' OR key LIKE 'feed:%')`,
      ...scoped,
    );
  }
  async function assertBinding(
    executor: Pick<WorkspaceSqlExecutor, 'get'>,
  ): Promise<void> {
    openGuard();
    if (authority.binding) {
      const value = await executor.get<{ value: string }>(
        `SELECT value FROM v3_workspace_meta WHERE ${predicate} AND key = 'authority_binding'`,
        ...scoped,
      );
      const stored = validateAuthorityBinding(
        JSON.parse(value?.value ?? 'null'),
      );
      if (
        stored?.fingerprint !== authority.binding.fingerprint ||
        stored.revoked ||
        BigInt(activation!) <= BigInt(stored.retiredThrough)
      )
        throw new WorkspaceAuthorityChangedError();
    }
    openGuard();
  }
  async function readScoped<T>(operation: () => Promise<T>): Promise<T> {
    await assertBinding(db);
    const result = await operation();
    await assertBinding(db);
    return result;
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
      (namespace, user_id, organization_id, kind, module, id, status, revision, updated_at, deleted, json, feed_generation, feed_revision, authorization_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(namespace, user_id, organization_id, kind, module, id) DO UPDATE SET
        status = excluded.status, revision = excluded.revision, updated_at = excluded.updated_at,
        deleted = excluded.deleted, json = excluded.json, feed_generation = excluded.feed_generation, feed_revision = excluded.feed_revision,
        authorization_json = excluded.authorization_json`,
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
      row.authorization ? JSON.stringify(row.authorization) : null,
    );
  }
  return {
    get: (kind, module, id) => readScoped(() => get(db, kind, module, id)),
    async list(kind, module, query) {
      return readScoped(async () => {
        const descending = query.order === 'desc';
        const orderBy = descending ? 'id DESC' : 'id';
        const cursorFilter = descending ? ' AND id < ?' : ' AND id > ?';
        const filter =
          (query.status === undefined ? '' : ' AND status = ?') +
          (query.idPrefix === undefined ? '' : ' AND id >= ? AND id < ?') +
          (query.after === undefined ? '' : cursorFilter);
        const params: SqlValue[] = [
          ...(query.status === undefined ? [] : [query.status]),
          ...(query.idPrefix === undefined
            ? []
            : [query.idPrefix, query.idPrefix + '\uffff']),
          ...(query.after === undefined ? [] : [query.after]),
        ];
        const rows = await db.all<SqlRow>(
          `SELECT ${columns} FROM v3_workspace_rows WHERE ${predicate} AND kind = ? AND module = ? AND deleted = 0${filter} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
          ...scoped,
          kind,
          module,
          ...params,
          query.limit,
          query.offset,
        );
        return rows.map(decode);
      });
    },
    getCursor: () => readScoped(() => meta(db, 'cursor')),
    getDomainCursor: async (domain) => {
      assertDomain(domain);
      return readScoped(async () =>
        decodeCursor(await meta(db, 'feed:' + domain)),
      );
    },
    getProjection: (domain) =>
      db.transaction(async (tx) => {
        await assertBinding(tx);
        return projection(tx, domain);
      }, openGuard),
    async getSettings() {
      return readScoped(async () => ({
        syncEnabled: (await meta(db, 'sync_enabled')) === 'true',
      }));
    },
    async commit(change, guard) {
      const completion = change.completeDraft;
      if (completion) assertDraftCompletion(completion);
      const transact = async (includeCompletion: boolean) => {
        let completed = false;
        const commitGuard = () => {
          guard();
          if (completed && completion && !draftCompletionEligible(completion))
            throw new WorkspaceDraftCompletionSuppressed();
        };
        await db.transaction(async (tx) => {
          await assertBinding(tx);
          guard();
          for (const expected of change.assertRows ?? []) {
            const actual = await get(
              tx,
              expected.kind,
              expected.module,
              expected.id,
            );
            guard();
            assertWorkspaceRowImage(actual, expected);
          }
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
            if (
              authority.binding &&
              row.authorization?.fingerprint !== authority.binding.fingerprint
            )
              throw new WorkspaceAuthorityChangedError();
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
            if (
              authority.binding &&
              update.kind !== 'invalidate' &&
              update.authorization?.fingerprint !==
                authority.binding.fingerprint
            )
              throw new WorkspaceAuthorityChangedError();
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
          if (
            includeCompletion &&
            completion &&
            (!authority.binding ||
              completion.row.authorization?.fingerprint ===
                authority.binding.fingerprint) &&
            draftCompletionEligible(completion)
          ) {
            const expected = completion.expected;
            const actual = await get(
              tx,
              expected.kind,
              expected.module,
              expected.id,
            );
            guard();
            if (
              sameWorkspaceRowImage(actual, expected) &&
              draftCompletionEligible(completion)
            ) {
              assertDraftCommit(actual, {
                type: 'draft',
                row: completion.row,
                expectedRevision: expected.revision,
              });
              completed = true;
              await put(tx, completion.row);
            }
          }
          commitGuard();
        }, commitGuard);
      };
      try {
        await transact(true);
      } catch (error) {
        if (!(error instanceof WorkspaceDraftCompletionSuppressed)) throw error;
        // Roll back the optional tombstone if input changed during a native
        // await, then retain the legitimate receipt in the same existing queue.
        await transact(false);
      }
    },
    retire() {
      retired = true;
    },
    async revoke(guardRetired) {
      if (!retired) throw new Error('Revocation cleanup requires retirement');
      await db.transaction(async (tx) => {
        guardRetired();
        if (authority.binding) {
          const stored = validateAuthorityBinding(
            JSON.parse((await meta(tx, 'authority_binding')) ?? 'null'),
          );
          if (
            stored?.fingerprint !== authority.binding.fingerprint ||
            stored.activation !== activation
          )
            return;
          await setMeta(
            tx,
            'authority_binding',
            JSON.stringify({
              ...stored,
              retiredThrough: stored.activation,
              revoked: true,
            }),
          );
        }
        await clearConfirmed(tx);
        await setMeta(tx, 'sync_enabled', 'false');
        guardRetired();
      }, guardRetired);
    },
    close: () => db.close(),
  };
}
