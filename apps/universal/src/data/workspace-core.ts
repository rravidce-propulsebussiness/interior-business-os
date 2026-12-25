import { sameScope } from './outbox.ts';
import {
  createWorkspaceAuthorityBoundary,
  validateWorkspaceTarget,
  WorkspaceAccessDeniedError,
  WorkspaceAuthorityChangedError,
} from './workspace-authority.ts';
import type {
  WorkspaceAuthorization,
  WorkspaceTarget,
} from './workspace-authority.ts';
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
      typeof options.access.getAuthority !== 'function')
  ) {
    throw new Error(
      'Verified access policy or explicit fixture mode is required',
    );
  }
  createWorkspaceAuthorityBoundary(options);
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
  const authority = createWorkspaceAuthorityBoundary({
    ...options,
    scope,
    access,
  });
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
  function failAuthority(error: unknown): void {
    if (error instanceof WorkspaceAuthorityChangedError) {
      revokeRequested = true;
      void close().catch(() => undefined);
    }
  }
  function guard(): void {
    if (retired) throw new Error('Workspace scope is closed');
    try {
      authority.assertCurrent();
    } catch (error) {
      failAuthority(error);
      throw error;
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
      guard();
    } catch {
      return;
    }
    notify();
  });
  async function read<T>(operation: () => Promise<T>): Promise<T> {
    try {
      guard();
      const result = await operation();
      guard();
      return result;
    } catch (error) {
      failAuthority(error);
      throw error;
    }
  }
  function write<T>(
    identity: string,
    operation: (check: () => void) => Promise<T>,
  ): Promise<T> {
    // Serialize per instance; backend transactions arbitrate other connections/tabs.
    const result = tail.then(async () => {
      const check = () => guard();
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
        failAuthority(error);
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
  function resource(row: WorkspaceRow) {
    return {
      id: row.id,
      ...(row.authorization?.branchId
        ? { branchId: row.authorization.branchId }
        : {}),
      ...(row.authorization?.projectId
        ? { projectId: row.authorization.projectId }
        : {}),
      ...(row.kind === 'record' && row.authorization?.projection
        ? { projection: row.authorization.projection }
        : {}),
    };
  }
  function mayReadRow(row: WorkspaceRow): boolean {
    guard();
    if (access.kind === 'fixture') return true;
    if (row.kind === 'record') {
      if (
        row.authorization?.fingerprint !== authority.binding!.fingerprint ||
        !row.authorization.projection
      )
        return false;
      return authority.allows('record:read', row.module, resource(row));
    }
    return authority.allows(
      row.authorization?.fingerprint === authority.binding!.fingerprint
        ? 'draft:read'
        : 'draft:recover',
      row.module,
      resource(row),
    );
  }
  function assertReadRow(row: WorkspaceRow): void {
    if (!mayReadRow(row)) throw new WorkspaceAccessDeniedError();
  }
  function assertModuleRead(kind: WorkspaceRow['kind'], module: string): void {
    guard();
    if (kind === 'record') authority.assert('record:read', module);
    else if (
      !authority.allows('draft:read', module) &&
      !authority.allows('draft:recover', module)
    )
      throw new WorkspaceAccessDeniedError();
  }
  async function draftAuthorization(
    module: string,
    id: string,
    before: WorkspaceRow | null,
  ): Promise<WorkspaceAuthorization | undefined> {
    if (access.kind === 'fixture') return undefined;
    let origin = before?.authorization;
    if (!before) {
      const confirmed = await persistence.get('record', module, id);
      guard();
      if (
        confirmed &&
        !confirmed.deleted &&
        confirmed.authorization?.fingerprint === authority.binding!.fingerprint
      ) {
        assertReadRow(confirmed);
        origin = confirmed.authorization;
      }
    }
    const target = {
      ...(origin?.branchId ? { branchId: origin.branchId } : {}),
      ...(origin?.projectId ? { projectId: origin.projectId } : {}),
    };
    if (
      before &&
      before.authorization?.fingerprint !== authority.binding!.fingerprint
    )
      authority.assert('draft:recover', module, { id, ...target });
    authority.assert('draft:write', module, { id, ...target });
    return { fingerprint: authority.binding!.fingerprint, ...target };
  }
  async function listRows(
    kind: WorkspaceRow['kind'],
    module: string,
    query: WorkspaceQuery = {},
  ): Promise<WorkspaceRow[]> {
    assertIdentity(module, query.after);
    assertModuleRead(kind, module);
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const status = query.status;
    let after = query.after;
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
    if (!search && access.kind === 'fixture')
      return persistence.list(kind, module, {
        limit,
        offset,
        status,
        after,
      });
    const result: WorkspaceRow[] = [];
    let matches = 0;
    while (result.length < limit) {
      guard();
      // Both backends seek within their existing scoped module/status index. Keep payload
      // batches bounded and never revisit the scanned prefix when search or grants filter it.
      const batch = Math.min(200, Math.max(50, limit - result.length));
      const page = await persistence.list(kind, module, {
        limit: batch,
        offset: 0,
        status,
        after,
      });
      for (const row of page) {
        if (!mayReadRow(row)) continue;
        if (
          search &&
          !row.json.toLocaleLowerCase().includes(search) &&
          !row.id.toLocaleLowerCase().includes(search)
        )
          continue;
        if (matches++ >= offset) result.push(row);
        if (result.length === limit) break;
      }
      if (page.length < batch) break;
      const next = page.at(-1)!.id;
      if (after !== undefined && next <= after)
        throw new Error('Invalid local page progression');
      after = next;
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
    try {
      guard();
      authority.assert('draft:write', module);
    } catch (error) {
      return Promise.reject(error);
    }
    return write(writeIdentity, async (check) => {
      const expectedRevision = expected();
      const before = await persistence.get('draft', module, id);
      check();
      const authorization = await draftAuthorization(module, id, before);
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
        ...(authorization ? { authorization } : {}),
      };
      const authorize = () => {
        check();
        authority.assert('draft:write', module, resource(row));
        if (
          before &&
          access.kind === 'verified' &&
          before.authorization?.fingerprint !== authority.binding!.fingerprint
        )
          authority.assert('draft:recover', module, resource(row));
      };
      await persistence.commit(
        { writes: [{ type: 'draft', row, expectedRevision }] },
        authorize,
      );
      check();
      committed?.(revision);
      return draft(row);
    });
  }
  function prepareProjection(
    batch: VerifiedSnapshot | VerifiedDelta,
    kind: 'snapshot' | 'delta',
  ): Exclude<WorkspaceProjectionCommit, { kind: 'invalidate' }> {
    guard();
    if (kind === 'delta') validateDelta(batch as VerifiedDelta, scope);
    else validateSnapshot(batch, scope);
    const moduleKey = domainModules[batch.domain];
    const action =
      kind === 'snapshot' ? 'projection:replace' : 'projection:delta';
    if (access.kind === 'verified') {
      if (
        batch.authorityFingerprint !== authority.binding!.fingerprint ||
        !batch.projection
      )
        throw new WorkspaceAccessDeniedError();
      authority.assertProjection(action, moduleKey, batch.projection);
    }
    const next = Object.freeze({ ...batch.next });
    const updatedAt = timestamp();
    return {
      kind,
      domain: batch.domain,
      expected: batch.expected ? { ...batch.expected } : null,
      next,
      updatedAt,
      ...(access.kind === 'verified'
        ? {
            authorization: {
              fingerprint: authority.binding!.fingerprint,
              projection: batch.projection!,
            },
          }
        : {}),
      deleteIds:
        kind === 'delta' ? [...(batch as VerifiedDelta).deleteIds] : [],
      rows: batch.records.map((item) => {
        const target: WorkspaceTarget = { ...item.target };
        validateWorkspaceTarget(target);
        if (batch.domain === 'project') {
          if (target.projectId !== undefined && target.projectId !== item.id)
            throw new WorkspaceAccessDeniedError();
        }
        const resolvedTarget =
          batch.domain === 'project'
            ? { ...target, projectId: item.id }
            : target;
        if (access.kind === 'verified')
          authority.assert(action, moduleKey, {
            id: item.id,
            projection: batch.projection!,
            ...resolvedTarget,
          });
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
          ...(access.kind === 'verified'
            ? {
                authorization: {
                  fingerprint: authority.binding!.fingerprint,
                  projection: batch.projection!,
                  ...resolvedTarget,
                },
              }
            : {}),
        };
      }),
    };
  }
  async function commitProjection(
    projection: Exclude<WorkspaceProjectionCommit, { kind: 'invalidate' }>,
    action: 'projection:replace' | 'projection:delta',
    check: () => void,
    authorityGuard?: () => void,
  ): Promise<void> {
    const deletionTargets: (WorkspaceTarget & {
      id: string;
      projection?: string;
    })[] = [];
    if (projection.authorization) {
      const before = await persistence.getProjection(projection.domain);
      check();
      const incoming = new Set(projection.rows.map((row) => row.id));
      const removed =
        projection.kind === 'snapshot'
          ? before.rows
              .filter((row) => !incoming.has(row.id))
              .map((row) => row.id)
          : projection.deleteIds;
      for (const id of removed) {
        const row = before.rows.find((item) => item.id === id);
        deletionTargets.push(
          row
            ? resource(row)
            : { id, projection: projection.authorization.projection },
        );
      }
    }
    await persistence.commit({ writes: [], projection }, () => {
      check();
      if (projection.authorization) {
        const moduleKey = domainModules[projection.domain];
        authority.assertProjection(
          action,
          moduleKey,
          projection.authorization.projection!,
        );
        for (const row of projection.rows)
          authority.assert(action, moduleKey, resource(row));
        for (const target of deletionTargets)
          authority.assert(action, moduleKey, target);
      }
      authorityGuard?.();
    });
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
    can(action, module, target) {
      try {
        guard();
        if (access.kind === 'fixture') return true;
      } catch {
        return false;
      }
      try {
        assertIdentity(module, target?.id);
        if (target)
          validateWorkspaceTarget({
            ...(target.branchId !== undefined
              ? { branchId: target.branchId }
              : {}),
            ...(target.projectId !== undefined
              ? { projectId: target.projectId }
              : {}),
          });
      } catch {
        return false;
      }
      try {
        return authority.allows(
          action,
          module,
          target ? { ...target, id: target.id ?? '' } : undefined,
        );
      } catch (error) {
        failAuthority(error);
        return false;
      }
    },
    list: (module, query) =>
      read(async () => (await listRows('record', module, query)).map(record)),
    get: (module, id) =>
      read(async () => {
        assertIdentity(module, id);
        assertModuleRead('record', module);
        const row = await persistence.get('record', module, id);
        return row && !row.deleted && mayReadRow(row) ? record(row) : null;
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
      guard();
      authority.assert('draft:write', module);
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
          guard();
          authority.assert('draft:write', module);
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
        assertModuleRead('draft', module);
        const row = await persistence.get('draft', module, id);
        return row && !row.deleted && mayReadRow(row) ? draft(row) : null;
      }),
    getDraftState: (module, id) =>
      read(async () => {
        assertIdentity(module, id);
        assertModuleRead('draft', module);
        const row = await persistence.get('draft', module, id);
        if (row && !mayReadRow(row)) return { draft: null, revision: null };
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
      try {
        guard();
        authority.assert('draft:write', module);
      } catch (error) {
        return Promise.reject(error);
      }
      return write(JSON.stringify(['draft', module, id]), async (check) => {
        const before = await persistence.get('draft', module, id);
        check();
        const authorization = await draftAuthorization(module, id, before);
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
          ...(authorization ? { authorization } : {}),
        };
        // Retain a revisioned tombstone to prevent delete/recreate ABA overwrites by a stale editor.
        await persistence.commit(
          { writes: [{ type: 'draft', row, expectedRevision }] },
          () => {
            check();
            authority.assert('draft:write', module, resource(row));
            if (
              before &&
              access.kind === 'verified' &&
              before.authorization?.fingerprint !==
                authority.binding!.fingerprint
            )
              authority.assert('draft:recover', module, resource(row));
          },
        );
      });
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
      return write('sync', (check) =>
        persistence.commit({ writes, cursor }, check),
      );
    },
    getCursor: () =>
      read(() => {
        if (access.kind !== 'fixture') throw new WorkspaceAccessDeniedError();
        return persistence.getCursor();
      }),
    cursor: (domain) =>
      read(async () => {
        assertDomain(domain);
        authority.assert('record:read', domainModules[domain]);
        const cursor = await persistence.getDomainCursor(domain);
        return cursor ? { ...cursor } : null;
      }),
    async replaceSnapshot(batch, authorityGuard) {
      const projection = prepareProjection(batch, 'snapshot');
      await write('feed:' + projection.domain, (check) =>
        commitProjection(
          projection,
          'projection:replace',
          check,
          authorityGuard,
        ),
      );
    },
    async applyDelta(batch, authorityGuard) {
      const projection = prepareProjection(batch, 'delta');
      await write('feed:' + projection.domain, (check) =>
        commitProjection(projection, 'projection:delta', check, authorityGuard),
      );
    },
    async invalidate(domain, authorityGuard) {
      guard();
      assertDomain(domain);
      authority.assert('projection:replace', domainModules[domain]);
      await write('feed:' + domain, async (check) => {
        const cursor = await persistence.getDomainCursor(domain);
        await persistence.commit(
          {
            writes: [],
            projection: { kind: 'invalidate', domain, expected: cursor },
          },
          () => {
            check();
            authority.assert('projection:replace', domainModules[domain]);
            authorityGuard?.();
          },
        );
      });
    },
    page: (domain, after, limit = 50) =>
      read(async () => {
        validateProjectionPage(domain, after, limit);
        const moduleKey = domainModules[domain];
        assertModuleRead('record', moduleKey);
        const rows: WorkspaceRow[] = [];
        let offset = 0;
        while (rows.length < limit) {
          const page = await persistence.list('record', moduleKey, {
            offset,
            limit: access.kind === 'fixture' ? limit : 200,
            after: after ?? '',
          });
          for (const row of page) {
            if (mayReadRow(row)) rows.push(row);
            if (rows.length === limit) break;
          }
          offset += page.length;
          if (access.kind === 'fixture' || page.length < 200) break;
        }
        return rows.map((row) => ({ id: row.id, body: row.json }));
      }),
    getSettings: () =>
      read(() => {
        authority.assert('settings:read', 'workspace', { id: 'settings' });
        return persistence.getSettings();
      }),
    setSyncEnabled(enabled) {
      if (typeof enabled !== 'boolean')
        return Promise.reject(new Error('Invalid sync setting'));
      try {
        guard();
        authority.assert('settings:write', 'workspace', { id: 'settings' });
      } catch (error) {
        return Promise.reject(error);
      }
      return write('settings', (check) =>
        persistence.commit({ writes: [], syncEnabled: enabled }, () => {
          check();
          authority.assert('settings:write', 'workspace', { id: 'settings' });
        }),
      );
    },
    subscribe(listener) {
      guard();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isActive() {
      try {
        guard();
        return true;
      } catch {
        return false;
      }
    },
    async flush() {
      guard();
      // Capture before awaiting. Work queued after this call belongs to the next drain.
      const accepted = [...pendingWrites];
      const currentTail = tail;
      await Promise.all([currentTail, ...accepted]);
      guard();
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
