import { permits, sameScope } from './outbox.ts';
import { validateDraftWrite } from './draft-store.ts';
import { assertDraftExpected } from './workspace-projection.ts';
import {
  assertDomain,
  domainModules,
  validateDelta,
  validateProjectionPage,
  validateSnapshot,
} from './record-store.ts';
import type { VerifiedSnapshot, VerifiedDelta } from './record-store.ts';
import type {
  JsonValue,
  ScopedWorkspaceStore,
  WorkspaceData,
  WorkspaceDraft,
  WorkspaceOptions,
  WorkspacePersistence,
  WorkspaceProjectionCommit,
  WorkspaceQuery,
  WorkspaceRecord,
  WorkspaceRow,
  WorkspaceWrite,
} from './workspace-types.ts';

const identity = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/;
const moduleName = /^[a-z][a-z0-9_-]{0,79}$/;

export function assertWorkspaceOptions(options: WorkspaceOptions): void {
  if (
    typeof options.scope?.userId !== 'string' ||
    typeof options.scope.organizationId !== 'string' ||
    !identity.test(options.scope.userId) ||
    !identity.test(options.scope.organizationId)
  ) {
    throw new Error('Invalid workspace scope');
  }
  if (
    options.access.kind !== 'fixture' &&
    (options.access.kind !== 'verified' ||
      typeof options.access.getLease !== 'function')
  ) {
    throw new Error(
      'Verified access policy or explicit fixture mode is required',
    );
  }
  if (
    options.access.kind === 'verified' &&
    !permits(
      options.access.getLease(),
      options.scope,
      'workspace:read',
      (options.now ?? Date.now)(),
    )
  ) {
    throw new Error('A current verified workspace access lease is required');
  }
}

function assertIdentity(module: string, id?: string): void {
  if (
    typeof module !== 'string' ||
    !moduleName.test(module) ||
    (id !== undefined && (typeof id !== 'string' || !identity.test(id)))
  ) {
    throw new Error('Invalid workspace record identity');
  }
}

function canonical(value: JsonValue, seen: Set<object>): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || seen.has(value))
    throw new Error('Draft must contain finite JSON data');
  seen.add(value);
  let result: JsonValue;
  if (Array.isArray(value)) result = value.map((item) => canonical(item, seen));
  else {
    if (
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    ) {
      throw new Error('Workspace data must be plain JSON');
    }
    const record: { [key: string]: JsonValue } = Object.create(null) as {
      [key: string]: JsonValue;
    };
    for (const key of Object.keys(value).sort())
      record[key] = canonical(value[key]!, seen);
    result = record;
  }
  seen.delete(value);
  return result;
}

function encodeData(data: WorkspaceData): string {
  if (!data || Array.isArray(data) || typeof data !== 'object')
    throw new Error('Expected a JSON record');
  const json = JSON.stringify(canonical(data, new Set()));
  if (json.length > 1_048_576)
    throw new Error(
      'Record exceeds local workspace size limit; store attachments separately',
    );
  return json;
}

// Backend calls this within its transaction. Equal revisions must represent the same server state.
export function shouldApplyWorkspaceRow(
  before: WorkspaceRow | null,
  after: WorkspaceRow,
): boolean {
  if (after.kind === 'draft' || !before) return true;
  if (before.feed || after.feed)
    throw new Error(
      'Domain projections require the feed checkpoint transaction',
    );
  if (after.revision < before.revision) return false;
  if (after.revision > before.revision) return true;
  if (
    before.deleted !== after.deleted ||
    before.status !== after.status ||
    before.json !== after.json
  ) {
    throw new Error('Conflicting server states for the same record revision');
  }
  return false;
}

export function createWorkspaceStore(
  persistence: WorkspacePersistence,
  options: WorkspaceOptions,
): ScopedWorkspaceStore {
  assertWorkspaceOptions(options);
  const scope = Object.freeze({ ...options.scope });
  const access = Object.freeze({ ...options.access });
  const now = options.now ?? Date.now;
  let retired = false;
  let tail: Promise<unknown> = Promise.resolve();
  let closing: Promise<void> | undefined;
  let revokeRequested = false;
  let editorSequence = 0;
  const listeners = new Set<() => void>();
  const pendingWrites = new Set<Promise<unknown>>();
  const failedWrites = new Map<string, unknown>();
  function notify(): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Isolated observer. */
      }
    }
  }
  function guard(permission: string): void {
    if (retired) throw new Error('Workspace scope is closed');
    if (
      access.kind === 'verified' &&
      !permits(access.getLease(), scope, permission, now())
    ) {
      throw new Error('Workspace access is missing, expired or revoked');
    }
  }
  function timestamp(): number {
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0)
      throw new Error('Invalid workspace clock');
    return time;
  }
  const stopExternal = persistence.subscribeExternal?.(() => {
    try {
      guard('workspace:read');
    } catch {
      return;
    }
    notify();
  });
  async function read<T>(operation: () => Promise<T>): Promise<T> {
    guard('workspace:read');
    const result = await operation();
    guard('workspace:read');
    return result;
  }
  function write<T>(
    permission: string,
    identity: string,
    operation: (check: () => void) => Promise<T>,
  ): Promise<T> {
    // Serialize per instance; backend transactions arbitrate other connections/tabs.
    const result = tail.then(async () => {
      const check = () => guard(permission);
      check();
      const value = await operation(check);
      check();
      notify();
      return value;
    });
    pendingWrites.add(result);
    void result.then(
      () => {
        pendingWrites.delete(result);
        failedWrites.delete(identity);
      },
      (error) => {
        pendingWrites.delete(result);
        failedWrites.set(identity, error);
      },
    );
    tail = result.catch(() => undefined);
    return result;
  }
  function record(row: WorkspaceRow): WorkspaceRecord {
    return {
      scope,
      module: row.module,
      id: row.id,
      status: row.status,
      revision: row.feed ? null : row.revision,
      ...(row.feed ? { checkpoint: { ...row.feed } } : {}),
      updatedAt: row.updatedAt,
      data: JSON.parse(row.json) as WorkspaceData,
      confirmation: 'server',
    };
  }
  function draft(row: WorkspaceRow): WorkspaceDraft {
    return {
      scope,
      module: row.module,
      id: row.id,
      revision: row.revision,
      updatedAt: row.updatedAt,
      data: JSON.parse(row.json) as WorkspaceData,
      confirmation: 'local-draft',
    };
  }
  async function listRows(
    kind: WorkspaceRow['kind'],
    module: string,
    query: WorkspaceQuery = {},
  ): Promise<WorkspaceRow[]> {
    assertIdentity(module);
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 500 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (query.search?.length ?? 0) > 500
    ) {
      throw new Error('Invalid local pagination');
    }
    const search = query.search?.trim().toLocaleLowerCase();
    if (!search)
      return persistence.list(kind, module, {
        limit,
        offset,
        status: query.status,
      });
    const result: WorkspaceRow[] = [];
    let scanned = 0;
    let matches = 0;
    while (result.length < limit) {
      guard('workspace:read');
      const page = await persistence.list(kind, module, {
        limit: 200,
        offset: scanned,
        status: query.status,
      });
      for (const row of page) {
        if (
          !row.json.toLocaleLowerCase().includes(search) &&
          !row.id.toLocaleLowerCase().includes(search)
        )
          continue;
        if (matches++ >= offset) result.push(row);
        if (result.length === limit) break;
      }
      scanned += page.length;
      if (page.length < 200) break;
    }
    return result;
  }
  function saveDraft(
    module: string,
    id: string,
    data: WorkspaceData,
    expected: () => number | null,
    writeIdentity: string,
    committed?: (revision: number) => void,
  ): Promise<WorkspaceDraft> {
    assertIdentity(module, id);
    let json: string;
    try {
      json = encodeData(data);
      validateDraftWrite(expected(), json);
    } catch (error) {
      failedWrites.set(writeIdentity, error);
      throw error;
    }
    return write('workspace:draft', writeIdentity, async (check) => {
      const expectedRevision = expected();
      const before = await persistence.get('draft', module, id);
      check();
      assertDraftExpected(before, expectedRevision);
      const revision = (before?.revision ?? 0) + 1;
      if (!Number.isSafeInteger(revision))
        throw new Error('Draft revision limit reached');
      const row: WorkspaceRow = {
        kind: 'draft',
        module,
        id,
        json,
        status: 'draft',
        revision,
        updatedAt: timestamp(),
        deleted: 0,
      };
      await persistence.commit(
        { writes: [{ type: 'draft', row, expectedRevision }] },
        check,
      );
      check();
      committed?.(revision);
      return draft(row);
    });
  }
  function prepareProjection(
    batch: VerifiedSnapshot | VerifiedDelta,
    kind: 'snapshot' | 'delta',
  ): WorkspaceProjectionCommit {
    if (kind === 'delta') validateDelta(batch as VerifiedDelta, scope);
    else validateSnapshot(batch, scope);
    const next = Object.freeze({ ...batch.next });
    const updatedAt = timestamp();
    return {
      kind,
      domain: batch.domain,
      expected: batch.expected ? { ...batch.expected } : null,
      next,
      updatedAt,
      deleteIds:
        kind === 'delta' ? [...(batch as VerifiedDelta).deleteIds] : [],
      rows: batch.records.map((item) => {
        const data = JSON.parse(item.body) as WorkspaceData;
        const status =
          typeof data.status === 'string' &&
          data.status.length > 0 &&
          data.status.length <= 100
            ? data.status
            : 'confirmed';
        return {
          kind: 'record',
          module: domainModules[batch.domain],
          id: item.id,
          json: encodeData(data),
          status,
          revision: 0,
          feed: next,
          updatedAt,
          deleted: 0,
        };
      }),
    };
  }
  function retire(): void {
    if (retired) return;
    retired = true;
    persistence.retire?.(revokeRequested);
    stopExternal?.();
    notify();
    listeners.clear();
  }
  function close(): Promise<void> {
    retire();
    return (closing ??= tail.then(async () => {
      try {
        if (revokeRequested)
          await persistence.revoke(() => {
            if (!retired)
              throw new Error('Revocation cleanup requires retirement');
          });
      } finally {
        await persistence.close();
      }
    }));
  }
  return {
    scope,
    mode: access.kind,
    list: (module, query) =>
      read(async () => (await listRows('record', module, query)).map(record)),
    get: (module, id) =>
      read(async () => {
        assertIdentity(module, id);
        const row = await persistence.get('record', module, id);
        return row && !row.deleted ? record(row) : null;
      }),
    saveDraft(module, id, data, expectedRevision) {
      return saveDraft(
        module,
        id,
        data,
        () => expectedRevision,
        JSON.stringify(['draft', module, id]),
      );
    },
    createDraftEditor(module, id, expectedRevision) {
      assertIdentity(module, id);
      validateDraftWrite(expectedRevision, '{}');
      guard('workspace:draft');
      let base = expectedRevision;
      let closed = false;
      let pending: Promise<unknown> = Promise.resolve();
      const editorIdentity = JSON.stringify([
        'editor',
        ++editorSequence,
        module,
        id,
      ]);
      return {
        save(data) {
          if (closed)
            return Promise.reject(new Error('Draft editor is closed'));
          // Enqueue now, not in a detached promise chain: workspace.flush sees every accepted edit.
          const result = saveDraft(
            module,
            id,
            data,
            () => base,
            editorIdentity,
            (revision) => {
              base = revision;
            },
          );
          pending = result.catch(() => undefined);
          return result;
        },
        async discard() {
          closed = true;
          await pending;
          guard('workspace:draft');
          failedWrites.delete(editorIdentity);
        },
        close() {
          closed = true;
        },
      };
    },
    getDraft: (module, id) =>
      read(async () => {
        assertIdentity(module, id);
        const row = await persistence.get('draft', module, id);
        return row && !row.deleted ? draft(row) : null;
      }),
    getDraftState: (module, id) =>
      read(async () => {
        assertIdentity(module, id);
        const row = await persistence.get('draft', module, id);
        return {
          draft: row && !row.deleted ? draft(row) : null,
          revision: row?.revision ?? null,
        };
      }),
    listDrafts: (module, query) =>
      read(async () => (await listRows('draft', module, query)).map(draft)),
    deleteDraft(module, id, expectedRevision) {
      assertIdentity(module, id);
      validateDraftWrite(expectedRevision, '{}');
      return write(
        'workspace:draft',
        JSON.stringify(['draft', module, id]),
        async (check) => {
          const before = await persistence.get('draft', module, id);
          check();
          assertDraftExpected(before, expectedRevision);
          const revision = (before?.revision ?? 0) + 1;
          if (!Number.isSafeInteger(revision))
            throw new Error('Draft revision limit reached');
          const row: WorkspaceRow = {
            kind: 'draft',
            module,
            id,
            json: '{}',
            status: 'deleted',
            revision,
            updatedAt: timestamp(),
            deleted: 1,
          };
          // Retain a revisioned tombstone to prevent delete/recreate ABA overwrites by a stale editor.
          await persistence.commit(
            { writes: [{ type: 'draft', row, expectedRevision }] },
            check,
          );
        },
      );
    },
    applyChangeBatch(batch) {
      if (access.kind !== 'fixture')
        return Promise.reject(
          new Error(
            'Legacy change batches are fixture-only; verified access requires domain feed contracts',
          ),
        );
      if (!sameScope(batch.scope, scope))
        return Promise.reject(new Error('Change batch scope mismatch'));
      if (
        (batch.expectedCursor !== null &&
          typeof batch.expectedCursor !== 'string') ||
        typeof batch.nextCursor !== 'string' ||
        !batch.nextCursor.length ||
        batch.nextCursor.length > 4096 ||
        (batch.expectedCursor?.length ?? 0) > 4096 ||
        batch.changes.length > 1000
      ) {
        return Promise.reject(new Error('Invalid change batch'));
      }
      const updatedAt = timestamp();
      const writes: WorkspaceWrite[] = batch.changes.map((change) => {
        assertIdentity(change.module, change.id);
        if (!Number.isSafeInteger(change.revision) || change.revision < 0)
          throw new Error('Invalid server revision');
        const status =
          change.kind === 'upsert' ? (change.status ?? 'confirmed') : 'deleted';
        if (typeof status !== 'string' || !status.length || status.length > 100)
          throw new Error('Invalid record status');
        return {
          type: 'put',
          row: {
            kind: 'record',
            module: change.module,
            id: change.id,
            revision: change.revision,
            updatedAt,
            status,
            deleted: change.kind === 'delete' ? 1 : 0,
            json: change.kind === 'upsert' ? encodeData(change.data) : '{}',
          },
        };
      });
      const cursor = { expected: batch.expectedCursor, next: batch.nextCursor };
      return write('workspace:sync', 'sync', (check) =>
        persistence.commit({ writes, cursor }, check),
      );
    },
    getCursor: () => read(() => persistence.getCursor()),
    cursor: (domain) =>
      read(async () => {
        assertDomain(domain);
        const cursor = await persistence.getDomainCursor(domain);
        return cursor ? { ...cursor } : null;
      }),
    async replaceSnapshot(batch, authorityGuard) {
      const projection = prepareProjection(batch, 'snapshot');
      await write('workspace:sync', 'feed:' + projection.domain, (check) =>
        persistence.commit({ writes: [], projection }, () => {
          check();
          authorityGuard?.();
        }),
      );
    },
    async applyDelta(batch, authorityGuard) {
      const projection = prepareProjection(batch, 'delta');
      await write('workspace:sync', 'feed:' + projection.domain, (check) =>
        persistence.commit({ writes: [], projection }, () => {
          check();
          authorityGuard?.();
        }),
      );
    },
    async invalidate(domain, authorityGuard) {
      assertDomain(domain);
      await write('workspace:sync', 'feed:' + domain, async (check) => {
        const cursor = await persistence.getDomainCursor(domain);
        await persistence.commit(
          {
            writes: [],
            projection: { kind: 'invalidate', domain, expected: cursor },
          },
          () => {
            check();
            authorityGuard?.();
          },
        );
      });
    },
    page: (domain, after, limit = 50) =>
      read(async () => {
        validateProjectionPage(domain, after, limit);
        const rows = await persistence.list('record', domainModules[domain], {
          offset: 0,
          limit,
          after: after ?? '',
        });
        return rows.map((row) => ({ id: row.id, body: row.json }));
      }),
    getSettings: () => read(() => persistence.getSettings()),
    setSyncEnabled(enabled) {
      if (typeof enabled !== 'boolean')
        return Promise.reject(new Error('Invalid sync setting'));
      return write('workspace:settings', 'settings', (check) =>
        persistence.commit({ writes: [], syncEnabled: enabled }, check),
      );
    },
    subscribe(listener) {
      guard('workspace:read');
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isActive() {
      try {
        guard('workspace:read');
        return true;
      } catch {
        return false;
      }
    },
    async flush() {
      guard('workspace:read');
      // Capture before awaiting. Work queued after this call belongs to the next drain.
      const accepted = [...pendingWrites];
      const currentTail = tail;
      await Promise.all([currentTail, ...accepted]);
      guard('workspace:read');
      if (failedWrites.size)
        throw new Error(
          'A previous local write failed; save or discard that draft before closing the workspace',
        );
    },
    close,
    revoke() {
      revokeRequested = true;
      return close();
    },
  };
}
