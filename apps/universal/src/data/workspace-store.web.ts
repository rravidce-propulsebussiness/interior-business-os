import {
  assertWorkspaceOptions,
  createWorkspaceStore,
  shouldApplyWorkspaceRow,
} from './workspace-core.ts';
import {
  assertDomain,
  domainForModule,
  domainModules,
  equalCursor,
  validateCursor,
} from './record-store.ts';
import type { Cursor, Domain } from './record-store.ts';
import {
  assertDraftCommit,
  planProjection,
  WorkspaceDraftConflictError,
} from './workspace-projection.ts';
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
  ScopedWorkspaceStore,
  WorkspaceOptions,
  WorkspacePersistence,
  WorkspaceRow,
} from './workspace-types.ts';
export type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
  WorkspaceRecord,
  WorkspaceDraft,
  WorkspaceData,
} from './workspace-types.ts';

type EncryptedRow = Omit<WorkspaceRow, 'json'> & {
  envelopeVersion?: 2 | 3 | 4 | 5 | 6 | 7;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
type PreparedRow = {
  before: EncryptedRow | null;
  next: WorkspaceRow | null;
  expectedRevision?: number | null;
};
type RawProjection = { cursor: Cursor | null; rows: EncryptedRow[] };
const rowKey = (
  kind: WorkspaceRow['kind'],
  module: string,
  id: string,
): string[] => [kind, module, id];
const mapKey = (kind: WorkspaceRow['kind'], module: string, id: string) =>
  JSON.stringify(rowKey(kind, module, id));
const moduleRange = (kind: WorkspaceRow['kind'], module: string) =>
  IDBKeyRange.bound([kind, module], [kind, module, '\uffff']);

function readRequest<T>(
  db: IDBDatabase,
  store: string,
  key: IDBValidKey,
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const request = tx.objectStore(store).get(key);
    let value: T | null = null;
    request.onsuccess = () => {
      value = (request.result as T | undefined) ?? null;
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(new Error('Workspace read aborted'));
    tx.onerror = () => reject(new Error('Workspace read failed'));
  });
}
function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    let cancelled = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      const rows = db.createObjectStore('rows', {
        keyPath: ['kind', 'module', 'id'],
      });
      rows.createIndex('module_page', ['kind', 'module', 'id']);
      rows.createIndex('status_page', ['kind', 'module', 'status', 'id']);
      db.createObjectStore('meta');
      db.createObjectStore('keys');
    };
    request.onerror = () =>
      reject(new Error('Cannot open persistent workspace database'));
    request.onblocked = () => {
      cancelled = true;
      reject(new Error('Workspace upgrade is blocked by another tab'));
    };
    request.onsuccess = () => {
      if (cancelled) {
        request.result.close();
        return;
      }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}
async function getEncryptionKey(
  db: IDBDatabase,
  guard: () => void,
): Promise<CryptoKey> {
  const candidate = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  guard();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['keys', 'rows'], 'readwrite');
    const request = tx.objectStore('keys').get('encryption');
    let key: CryptoKey | undefined;
    let failure: unknown;
    const abort = (error: unknown) => {
      failure = error;
      tx.abort();
    };
    tx.oncomplete = () =>
      key
        ? resolve(key)
        : reject(new Error('Workspace encryption key is unavailable'));
    tx.onabort = tx.onerror = () =>
      reject(failure ?? new Error('Cannot persist browser encryption key'));
    request.onsuccess = () => {
      try {
        guard();
        const existing = request.result as CryptoKey | undefined;
        if (existing) {
          if (
            existing.type !== 'secret' ||
            existing.extractable ||
            existing.algorithm.name !== 'AES-GCM'
          )
            throw new Error('Invalid browser workspace encryption key');
          key = existing;
          return;
        }
        const count = tx.objectStore('rows').count();
        count.onsuccess = () => {
          try {
            guard();
            if (count.result !== 0)
              throw new Error(
                'Existing workspace has lost its encryption key; recovery is required',
              );
            key = candidate;
            const added = tx.objectStore('keys').add(key, 'encryption');
            added.onsuccess = () => {
              try {
                guard();
              } catch (error) {
                abort(error);
              }
            };
          } catch (error) {
            abort(error);
          }
        };
      } catch (error) {
        abort(error);
      }
    };
  });
}
function identical(a: EncryptedRow | null, b: EncryptedRow | null): boolean {
  if (a === null || b === null) return a === b;
  const bytesEqual = (left: Uint8Array, right: Uint8Array) =>
    left.length === right.length &&
    left.every((value, index) => value === right[index]);
  return (
    a.kind === b.kind &&
    a.module === b.module &&
    a.id === b.id &&
    a.status === b.status &&
    a.revision === b.revision &&
    a.updatedAt === b.updatedAt &&
    a.deleted === b.deleted &&
    a.envelopeVersion === b.envelopeVersion &&
    JSON.stringify(a.authorization ?? null) ===
      JSON.stringify(b.authorization ?? null) &&
    equalCursor(a.feed ?? null, b.feed ?? null) &&
    bytesEqual(a.iv, b.iv) &&
    bytesEqual(new Uint8Array(a.ciphertext), new Uint8Array(b.ciphertext))
  );
}
function storedCursor(value: unknown): Cursor | null {
  if (value === null || value === undefined) return null;
  const cursor = value as Cursor;
  validateCursor(cursor);
  return { generation: cursor.generation, revision: cursor.revision };
}

export async function openWorkspaceStore(
  options: WorkspaceOptions,
): Promise<ScopedWorkspaceStore> {
  options = {
    ...options,
    scope: { ...options.scope },
    access: { ...options.access },
  };
  assertWorkspaceOptions(options);
  const authority = createWorkspaceAuthorityBoundary(options);
  const openingGuard = () => authority.assertCurrent();
  openingGuard();
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle)
    throw new Error(
      'Persistent encrypted browser storage requires IndexedDB and WebCrypto in a secure context',
    );
  const scopeIdentity = JSON.stringify([
    options.access.kind,
    options.scope.userId,
    options.scope.organizationId,
  ]);
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(scopeIdentity),
  );
  const digest = Array.from(new Uint8Array(bytes), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
  const db = await openDatabase(
    `business-os-v3-${options.access.kind}-${digest}`,
  );
  try {
    const key = await getEncryptionKey(db, openingGuard);
    let authorityRotated = false;
    let activation: string | null = null;
    if (authority.binding) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['rows', 'meta'], 'readwrite');
        let failure: unknown;
        const check = () => {
          try {
            openingGuard();
            return true;
          } catch (error) {
            failure = error;
            tx.abort();
            return false;
          }
        };
        tx.oncomplete = () => resolve();
        tx.onabort = tx.onerror = () =>
          reject(failure ?? new Error('Cannot bind workspace authority'));
        const meta = tx.objectStore('meta');
        const request = meta.get('authority_binding');
        request.onsuccess = () => {
          if (!check()) return;
          try {
            const stored = validateAuthorityBinding(request.result);
            const admitted = nextAuthorityBinding(stored, authority.binding!);
            activation = admitted.activation;
            authorityRotated =
              stored?.fingerprint !== authority.binding!.fingerprint ||
              stored?.revoked === true;
            if (authorityRotated) {
              const rows = tx.objectStore('rows').openCursor();
              rows.onsuccess = () => {
                if (!check()) return;
                const cursor = rows.result;
                if (!cursor) return;
                if ((cursor.value as EncryptedRow).kind === 'record')
                  cursor.delete();
                cursor.continue();
              };
              meta.delete('cursor');
              for (const domain of Object.keys(domainModules))
                meta.delete('feed:' + domain);
              meta.put(false, 'sync_enabled');
            }
            const changed = meta.put(admitted, 'authority_binding');
            changed.onsuccess = () => {
              check();
            };
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
      });
      openingGuard();
    }
    function associatedData(
      row: Omit<WorkspaceRow, 'json'> & {
        envelopeVersion?: 2 | 3 | 4 | 5 | 6 | 7;
      },
    ): Uint8Array<ArrayBuffer> {
      const legacy = [
        scopeIdentity,
        row.kind,
        row.module,
        row.id,
        row.status,
        row.revision,
        row.updatedAt,
        row.deleted,
      ];
      if (row.envelopeVersion === undefined) {
        if (row.feed !== undefined || row.authorization !== undefined)
          throw new Error('Unauthenticated legacy feed metadata');
        return new TextEncoder().encode(JSON.stringify(legacy));
      }
      if (
        row.envelopeVersion !== 2 &&
        row.envelopeVersion !== 3 &&
        row.envelopeVersion !== 4 &&
        row.envelopeVersion !== 5 &&
        row.envelopeVersion !== 6 &&
        row.envelopeVersion !== 7
      )
        throw new Error('Unsupported workspace encryption envelope');
      if (row.envelopeVersion === 2 && row.authorization !== undefined)
        throw new Error('Unauthenticated workspace authority metadata');
      if (row.feed) validateCursor(row.feed);
      const authorization = storedWorkspaceAuthorization(row.authorization);
      if (authorization?.edit && row.feed !== undefined)
        throw new Error(
          'Draft admission metadata cannot carry a feed checkpoint',
        );
      if (
        authorization?.submission &&
        (authorization.submission.id === row.id ||
          row.revision <= authorization.submission.revision)
      )
        throw new Error('Invalid gate draft submission correlation');
      if (
        (row.envelopeVersion === 3 ||
          row.envelopeVersion === 4 ||
          row.envelopeVersion === 5 ||
          row.envelopeVersion === 6 ||
          row.envelopeVersion === 7) &&
        !authorization
      )
        throw new Error('Missing workspace authority metadata');
      if (
        authorization?.edit?.kind === 'lead-edit-v1' &&
        (row.envelopeVersion !== 4 ||
          row.kind !== 'draft' ||
          row.module !== 'leads')
      )
        throw new Error('Unauthenticated lead draft admission metadata');
      if (
        row.envelopeVersion === 4 &&
        authorization?.edit?.kind !== 'lead-edit-v1'
      )
        throw new Error('Missing lead draft admission metadata');
      if (
        authorization?.edit?.kind === 'project-gate-v1' &&
        (row.envelopeVersion !== 5 ||
          row.kind !== 'draft' ||
          row.module !== PROJECT_GATE_DRAFT_MODULE)
      )
        throw new Error('Unauthenticated gate draft admission metadata');
      if (
        row.envelopeVersion === 5 &&
        authorization?.edit?.kind !== 'project-gate-v1'
      )
        throw new Error('Missing gate draft admission metadata');
      if (
        authorization?.edit?.kind === 'lead-create-v1' &&
        (row.envelopeVersion !== 6 ||
          row.kind !== 'draft' ||
          row.module !== LEAD_CREATE_DRAFT_MODULE)
      )
        throw new Error('Unauthenticated lead capture admission metadata');
      if (
        row.envelopeVersion === 6 &&
        authorization?.edit?.kind !== 'lead-create-v1'
      )
        throw new Error('Missing lead capture admission metadata');
      if (
        authorization?.edit?.kind === 'project-site-report-v1' &&
        (row.envelopeVersion !== 7 ||
          row.kind !== 'draft' ||
          row.module !== PROJECT_SITE_REPORT_DRAFT_MODULE)
      )
        throw new Error('Unauthenticated report draft admission metadata');
      if (
        row.envelopeVersion === 7 &&
        authorization?.edit?.kind !== 'project-site-report-v1'
      )
        throw new Error('Missing report draft admission metadata');
      return new TextEncoder().encode(
        JSON.stringify([
          ...legacy,
          row.envelopeVersion,
          row.feed?.generation ?? null,
          row.feed?.revision ?? null,
          ...(row.envelopeVersion === 3 ||
          row.envelopeVersion === 4 ||
          row.envelopeVersion === 5 ||
          row.envelopeVersion === 6 ||
          row.envelopeVersion === 7
            ? [
                authorization!.fingerprint,
                authorization!.projection ?? null,
                authorization!.branchId ?? null,
                authorization!.projectId ?? null,
              ]
            : []),
          ...(row.envelopeVersion === 4 &&
          authorization?.edit?.kind === 'lead-edit-v1'
            ? [
                authorization!.edit!.kind,
                authorization!.edit!.fingerprint,
                authorization!.edit!.enrollmentGeneration,
                authorization!.edit!.baseVersion,
              ]
            : []),
          ...(row.envelopeVersion === 5 &&
          authorization?.edit?.kind === 'project-gate-v1'
            ? [
                authorization.edit.kind,
                authorization.edit.fingerprint,
                authorization.edit.enrollmentGeneration,
                authorization.edit.authorizationEpoch,
                authorization.edit.projectIncarnation,
                authorization.submission?.id ?? null,
                authorization.submission?.revision ?? null,
              ]
            : []),
          ...(row.envelopeVersion === 6 &&
          authorization?.edit?.kind === 'lead-create-v1'
            ? [
                authorization.edit.kind,
                authorization.edit.fingerprint,
                authorization.edit.enrollmentGeneration,
                authorization.edit.authorizationEpoch,
                authorization.edit.catalogEpoch,
                authorization.submission?.id ?? null,
                authorization.submission?.revision ?? null,
              ]
            : []),
          ...(row.envelopeVersion === 7 &&
          authorization?.edit?.kind === 'project-site-report-v1'
            ? [
                authorization.edit.kind,
                authorization.edit.fingerprint,
                authorization.edit.enrollmentGeneration,
                authorization.edit.authorizationEpoch,
                authorization.edit.projectIncarnation,
                authorization.edit.reportContext,
                authorization.submission?.id ?? null,
                authorization.submission?.revision ?? null,
              ]
            : []),
        ]),
      );
    }
    async function seal(row: WorkspaceRow): Promise<EncryptedRow> {
      const { json, ...fields } = row;
      const metadata = {
        ...fields,
        envelopeVersion: (row.authorization?.edit?.kind ===
        'project-site-report-v1'
          ? 7
          : row.authorization?.edit?.kind === 'lead-create-v1'
            ? 6
            : row.authorization?.edit?.kind === 'project-gate-v1'
              ? 5
              : row.authorization?.edit
                ? 4
                : row.authorization
                  ? 3
                  : 2) as 2 | 3 | 4 | 5 | 6 | 7,
      };
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: associatedData(metadata) },
        key,
        new TextEncoder().encode(json),
      );
      return { ...metadata, iv, ciphertext };
    }
    async function unseal(row: EncryptedRow): Promise<WorkspaceRow> {
      try {
        const { iv, ciphertext, ...metadata } = row;
        const plaintext = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv, additionalData: associatedData(metadata) },
          key,
          ciphertext,
        );
        const { envelopeVersion: _version, ...fields } = metadata;
        void _version;
        return {
          ...fields,
          json: new TextDecoder('utf-8', { fatal: true }).decode(plaintext),
        };
      } catch {
        throw new Error('Workspace record failed integrity verification');
      }
    }
    // Upgrade only legacy revision-zero drafts, preserving their raw payload and authenticating the
    // new revision. Metadata is never changed without re-encryption; a failed upgrade rolls back.
    const legacyRows = await new Promise<EncryptedRow[]>((resolve, reject) => {
      const tx = db.transaction('rows', 'readonly');
      const request = tx
        .objectStore('rows')
        .getAll(IDBKeyRange.bound(['draft'], ['draft', '\uffff', '\uffff']));
      let rows: EncryptedRow[] = [];
      request.onsuccess = () => {
        rows = (request.result as EncryptedRow[]).filter(
          (row) => row.kind === 'draft' && row.revision === 0,
        );
      };
      tx.oncomplete = () => resolve(rows);
      tx.onabort = tx.onerror = () =>
        reject(new Error('Cannot inspect workspace format'));
    });
    if (legacyRows.length) {
      const upgraded = await Promise.all(
        legacyRows.map(async (before) => ({
          before,
          after: await seal({ ...(await unseal(before)), revision: 1 }),
        })),
      );
      openingGuard();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('rows', 'readwrite');
        let failure: unknown;
        tx.oncomplete = () => resolve();
        tx.onabort = tx.onerror = () =>
          reject(failure ?? new Error('Workspace draft upgrade failed'));
        for (const item of upgraded) {
          const request = tx
            .objectStore('rows')
            .get(rowKey(item.before.kind, item.before.module, item.before.id));
          request.onsuccess = () => {
            try {
              openingGuard();
              if (!identical(request.result ?? null, item.before))
                throw new Error(
                  'Workspace changed during draft upgrade; retry opening',
                );
              const changed = tx.objectStore('rows').put(item.after);
              changed.onsuccess = () => {
                try {
                  openingGuard();
                } catch (error) {
                  failure = error;
                  tx.abort();
                }
              };
            } catch (error) {
              failure = error;
              tx.abort();
            }
          };
        }
      });
    }
    openingGuard();
    let retired = false;
    const activeWrites = new Set<IDBTransaction>();
    const externalListeners = new Set<() => void>();
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(
            `business-os-v3-${options.access.kind}-${digest}`,
          )
        : null;
    const isActivation = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^(?:0|[1-9][0-9]{0,18})$/.test(value) &&
      BigInt(value) <= 9223372036854775807n;
    if (channel)
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (
          event.data &&
          typeof event.data === 'object' &&
          'revoked' in event.data &&
          event.data.revoked === true &&
          (!authority.binding ||
            ('fingerprint' in event.data &&
              event.data.fingerprint === authority.binding.fingerprint &&
              'activation' in event.data &&
              isActivation(event.data.activation) &&
              BigInt(event.data.activation) >= BigInt(activation!)))
        ) {
          void workspace?.close().catch(() => undefined);
          return;
        }
        if (
          authority.binding &&
          event.data &&
          typeof event.data === 'object' &&
          'authorityFingerprint' in event.data &&
          'activation' in event.data &&
          isActivation(event.data.activation) &&
          BigInt(event.data.activation) > BigInt(activation!) &&
          (event.data.authorityFingerprint !== authority.binding.fingerprint ||
            ('retiredThrough' in event.data &&
              isActivation(event.data.retiredThrough) &&
              BigInt(activation!) <= BigInt(event.data.retiredThrough)))
        ) {
          void workspace?.close().catch(() => undefined);
          return;
        }
        for (const listener of externalListeners) {
          try {
            listener();
          } catch {
            /* Isolated observer. */
          }
        }
      };
    async function assertBinding(): Promise<void> {
      if (retired) throw new Error('Workspace scope is closed');
      openingGuard();
      if (authority.binding) {
        const stored = validateAuthorityBinding(
          await readRequest(db, 'meta', 'authority_binding'),
        );
        if (
          stored?.fingerprint !== authority.binding.fingerprint ||
          stored.revoked ||
          BigInt(activation!) <= BigInt(stored.retiredThrough)
        )
          throw new WorkspaceAuthorityChangedError();
      }
      if (retired) throw new Error('Workspace scope is closed');
      openingGuard();
    }
    async function readScoped<T>(operation: () => Promise<T>): Promise<T> {
      await assertBinding();
      const result = await operation();
      await assertBinding();
      return result;
    }
    function readProjection(domain: Domain): Promise<RawProjection> {
      assertDomain(domain);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(['rows', 'meta'], 'readonly');
        const rows = tx
          .objectStore('rows')
          .index('module_page')
          .getAll(moduleRange('record', domainModules[domain]));
        const cursor = tx.objectStore('meta').get('feed:' + domain);
        tx.oncomplete = () => {
          try {
            resolve({
              cursor: storedCursor(cursor.result),
              rows: rows.result as EncryptedRow[],
            });
          } catch (error) {
            reject(error);
          }
        };
        tx.onabort = tx.onerror = () =>
          reject(new Error('Workspace projection read failed'));
      });
    }
    const persistence: WorkspacePersistence = {
      async get(kind, module, id) {
        return readScoped(async () => {
          const value = await readRequest<EncryptedRow>(
            db,
            'rows',
            rowKey(kind, module, id),
          );
          return value ? unseal(value) : null;
        });
      },
      async list(kind, module, query) {
        return readScoped(async () => {
          const { after, idPrefix, order } = query;
          const descending = order === 'desc';
          if (descending && after !== undefined && after === idPrefix)
            return [];
          const values = await new Promise<EncryptedRow[]>(
            (resolve, reject) => {
              const tx = db.transaction('rows', 'readonly');
              const hasStatus = query.status !== undefined;
              const index = tx
                .objectStore('rows')
                .index(hasStatus ? 'status_page' : 'module_page');
              const prefix = hasStatus
                ? [kind, module, query.status!]
                : [kind, module];
              const lower = idPrefix ? [...prefix, idPrefix] : prefix;
              const upper = [...prefix, (idPrefix ?? '') + '\uffff'];
              const cursor = after === undefined ? null : [...prefix, after];
              const request = index.openCursor(
                IDBKeyRange.bound(
                  !descending && cursor ? cursor : lower,
                  descending && cursor ? cursor : upper,
                  !descending && cursor !== null,
                  descending && cursor !== null,
                ),
                descending ? 'prev' : 'next',
              );
              let skipped = 0;
              const page: EncryptedRow[] = [];
              request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor || page.length >= query.limit) return;
                const row = cursor.value as EncryptedRow;
                if (!row.deleted && skipped++ >= query.offset) page.push(row);
                cursor.continue();
              };
              tx.oncomplete = () => resolve(page);
              tx.onabort = tx.onerror = () =>
                reject(new Error('Workspace page read failed'));
            },
          );
          return Promise.all(values.map(unseal));
        });
      },
      getCursor: () =>
        readScoped(() => readRequest<string>(db, 'meta', 'cursor')),
      getDomainCursor: async (domain) => {
        assertDomain(domain);
        return readScoped(async () =>
          storedCursor(await readRequest<Cursor>(db, 'meta', 'feed:' + domain)),
        );
      },
      async getProjection(domain) {
        return readScoped(async () => {
          const raw = await readProjection(domain);
          return {
            cursor: raw.cursor,
            rows: await Promise.all(raw.rows.map(unseal)),
          };
        });
      },
      async getSettings() {
        return readScoped(async () => ({
          syncEnabled:
            (await readRequest<boolean>(db, 'meta', 'sync_enabled')) === true,
        }));
      },
      async commit(change, guard) {
        await assertBinding();
        guard();
        const completion = change.completeDraft;
        if (completion) assertDraftCompletion(completion);
        const assertions = await Promise.all(
          (change.assertRows ?? []).map(async (expected) => {
            const identity = rowKey(
              expected.kind,
              expected.module,
              expected.id,
            );
            const before = await readRequest<EncryptedRow>(
              db,
              'rows',
              identity,
            );
            const actual = before ? await unseal(before) : null;
            guard();
            assertWorkspaceRowImage(actual, expected);
            return { identity, before, expected };
          }),
        );
        const prepared = new Map<string, PreparedRow>();
        const legacyDomains = new Set<Domain>();
        for (const write of change.writes) {
          const row = write.row;
          if (
            authority.binding &&
            row.authorization?.fingerprint !== authority.binding.fingerprint
          )
            throw new WorkspaceAuthorityChangedError();
          const identity = mapKey(row.kind, row.module, row.id);
          let entry = prepared.get(identity);
          if (!entry) {
            const before = await readRequest<EncryptedRow>(
              db,
              'rows',
              rowKey(row.kind, row.module, row.id),
            );
            entry = { before, next: before ? await unseal(before) : null };
            prepared.set(identity, entry);
          }
          if (write.type === 'draft') {
            assertDraftCommit(entry.next, write);
            entry.expectedRevision = write.expectedRevision;
            entry.next = row;
          } else {
            const domain = domainForModule(row.module);
            if (row.kind === 'record' && domain) legacyDomains.add(domain);
            if (shouldApplyWorkspaceRow(entry.next, row)) entry.next = row;
          }
          guard();
        }
        let beforeProjection: RawProjection | undefined;
        if (change.projection) {
          const update = change.projection;
          if (
            authority.binding &&
            update.kind !== 'invalidate' &&
            update.authorization?.fingerprint !== authority.binding.fingerprint
          )
            throw new WorkspaceAuthorityChangedError();
          beforeProjection = await readProjection(update.domain);
          const rows = await Promise.all(beforeProjection.rows.map(unseal));
          const planned = planProjection(
            { cursor: beforeProjection.cursor, rows },
            update,
          );
          const originals = new Map(
            beforeProjection.rows.map((row) => [row.id, row]),
          );
          for (const row of planned)
            prepared.set(mapKey(row.kind, row.module, row.id), {
              before: originals.get(row.id) ?? null,
              next: row,
            });
          if (update.kind === 'invalidate')
            for (const before of beforeProjection.rows) {
              prepared.set(mapKey(before.kind, before.module, before.id), {
                before,
                next: null,
              });
            }
        }
        // WebCrypto runs outside the IDB transaction. The final transaction compares every prepared
        // row and the complete domain image/checkpoint, so another tab cannot be overwritten.
        const changes = await Promise.all(
          [...prepared].map(async ([identity, entry]) => ({
            identity: JSON.parse(identity) as string[],
            before: entry.before,
            expectedRevision: entry.expectedRevision,
            next: entry.next ? await seal(entry.next) : null,
          })),
        );
        let optional:
          | { identity: string[]; before: EncryptedRow; next: EncryptedRow }
          | undefined;
        if (
          completion &&
          (!authority.binding ||
            completion.row.authorization?.fingerprint ===
              authority.binding.fingerprint) &&
          draftCompletionEligible(completion)
        ) {
          const expected = completion.expected;
          const identity = rowKey(expected.kind, expected.module, expected.id);
          if (prepared.has(mapKey(expected.kind, expected.module, expected.id)))
            throw new Error(
              'A conditional completion cannot also be a mandatory draft write',
            );
          const before = await readRequest<EncryptedRow>(db, 'rows', identity);
          const actual = before ? await unseal(before) : null;
          guard();
          if (
            before &&
            sameWorkspaceRowImage(actual, expected) &&
            draftCompletionEligible(completion)
          ) {
            assertDraftCommit(actual, {
              type: 'draft',
              row: completion.row,
              expectedRevision: expected.revision,
            });
            optional = { identity, before, next: await seal(completion.row) };
          }
        }
        await assertBinding();
        guard();
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(['rows', 'meta'], 'readwrite');
            activeWrites.add(tx);
            let failure: unknown;
            let completionApplied = false;
            let optionalMatches = true;
            const abort = (error: unknown) => {
              failure = error;
              try {
                tx.abort();
              } catch {
                /* Already aborted. */
              }
            };
            const check = () => {
              try {
                guard();
                if (
                  completionApplied &&
                  completion &&
                  !draftCompletionEligible(completion)
                )
                  throw new WorkspaceDraftCompletionSuppressed();
                return true;
              } catch (error) {
                abort(error);
                return false;
              }
            };
            tx.oncomplete = () => {
              activeWrites.delete(tx);
              resolve();
            };
            tx.onabort = () => {
              activeWrites.delete(tx);
              reject(failure ?? new Error('Workspace transaction aborted'));
            };
            tx.onerror = () =>
              reject(failure ?? new Error('Workspace transaction failed'));
            const rows = tx.objectStore('rows');
            const meta = tx.objectStore('meta');
            let remaining =
              changes.length +
              assertions.length +
              (optional ? 1 : 0) +
              legacyDomains.size +
              (change.cursor ? 1 : 0) +
              (change.projection ? 2 : 0) +
              (authority.binding ? 1 : 0);
            const watched = (request: IDBRequest) => {
              request.onsuccess = () => {
                check();
              };
            };
            const apply = () => {
              if (!check()) return;
              for (const item of changes) {
                if (!check()) return;
                watched(
                  item.next ? rows.put(item.next) : rows.delete(item.identity),
                );
              }
              if (
                optional &&
                optionalMatches &&
                completion &&
                draftCompletionEligible(completion)
              ) {
                completionApplied = true;
                watched(rows.put(optional.next));
              }
              if (change.cursor)
                watched(meta.put(change.cursor.next, 'cursor'));
              if (change.syncEnabled !== undefined)
                watched(meta.put(change.syncEnabled, 'sync_enabled'));
              if (change.projection) {
                const update = change.projection;
                watched(
                  update.kind === 'invalidate'
                    ? meta.delete('feed:' + update.domain)
                    : meta.put(update.next, 'feed:' + update.domain),
                );
              }
            };
            const checked = (verify: () => void) => {
              try {
                guard();
                verify();
                if (--remaining === 0) apply();
              } catch (error) {
                abort(error);
              }
            };
            if (!remaining) {
              apply();
              return;
            }
            if (authority.binding) {
              const request = meta.get('authority_binding');
              request.onsuccess = () =>
                checked(() => {
                  const stored = validateAuthorityBinding(request.result);
                  if (
                    stored?.fingerprint !== authority.binding!.fingerprint ||
                    stored.revoked ||
                    BigInt(activation!) <= BigInt(stored.retiredThrough)
                  )
                    throw new WorkspaceAuthorityChangedError();
                });
            }
            for (const assertion of assertions) {
              const request = rows.get(assertion.identity);
              request.onsuccess = () =>
                checked(() => {
                  const actual =
                    (request.result as EncryptedRow | undefined) ?? null;
                  if (!identical(actual, assertion.before))
                    throw new WorkspaceDraftConflictError(
                      assertion.expected.revision,
                      actual?.revision ?? null,
                    );
                });
            }
            if (optional) {
              const candidate = optional;
              const request = rows.get(candidate.identity);
              request.onsuccess = () =>
                checked(() => {
                  const actual =
                    (request.result as EncryptedRow | undefined) ?? null;
                  optionalMatches = identical(actual, candidate.before);
                });
            }
            for (const item of changes) {
              const request = rows.get(item.identity);
              request.onsuccess = () =>
                checked(() => {
                  const current =
                    (request.result as EncryptedRow | undefined) ?? null;
                  if (!identical(current, item.before)) {
                    if (item.expectedRevision !== undefined)
                      throw new WorkspaceDraftConflictError(
                        item.expectedRevision,
                        current?.revision ?? null,
                      );
                    throw new Error(
                      change.projection
                        ? 'Concurrent domain projection; refresh before applying'
                        : 'Concurrent workspace change; reload before retrying',
                    );
                  }
                });
            }
            for (const domain of legacyDomains) {
              const request = meta.get('feed:' + domain);
              request.onsuccess = () =>
                checked(() => {
                  if (request.result !== undefined)
                    throw new Error(
                      'Domain projections require the feed checkpoint transaction',
                    );
                });
            }
            if (change.cursor) {
              const request = meta.get('cursor');
              request.onsuccess = () =>
                checked(() => {
                  if ((request.result ?? null) !== change.cursor!.expected)
                    throw new Error(
                      'Stale synchronization cursor; reload before applying changes',
                    );
                });
            }
            if (change.projection) {
              const update = change.projection;
              const checkpoint = meta.get('feed:' + update.domain);
              checkpoint.onsuccess = () =>
                checked(() => {
                  if (
                    !equalCursor(
                      storedCursor(checkpoint.result),
                      update.expected,
                    )
                  )
                    throw new Error(
                      'Stale feed checkpoint; refresh before applying',
                    );
                });
              const complete = rows
                .index('module_page')
                .getAll(moduleRange('record', domainModules[update.domain]));
              complete.onsuccess = () =>
                checked(() => {
                  const current = complete.result as EncryptedRow[];
                  const before = beforeProjection!.rows;
                  if (
                    current.length !== before.length ||
                    current.some((row, i) => !identical(row, before[i]!))
                  )
                    throw new Error(
                      'Concurrent domain projection; refresh before applying',
                    );
                });
            }
          });
        } catch (error) {
          if (!(error instanceof WorkspaceDraftCompletionSuppressed))
            throw error;
          // Late input suppresses local cleanup, not a valid server receipt.
          // Reuse this persistence connection and the same mandatory CAS writes.
          return persistence.commit(
            { ...change, completeDraft: undefined },
            guard,
          );
        }
        channel?.postMessage({ changed: true });
      },
      subscribeExternal(listener) {
        externalListeners.add(listener);
        return () => {
          externalListeners.delete(listener);
        };
      },
      retire(revoked) {
        retired = true;
        if (revoked)
          channel?.postMessage({
            revoked: true,
            fingerprint: authority.binding?.fingerprint,
            activation,
          });
        for (const tx of activeWrites) {
          try {
            tx.abort();
          } catch {
            /* Already finished. */
          }
        }
      },
      async revoke(guardRetired) {
        guardRetired();
        if (!retired) throw new Error('Revocation cleanup requires retirement');
        channel?.postMessage({
          revoked: true,
          fingerprint: authority.binding?.fingerprint,
          activation,
        });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['rows', 'meta'], 'readwrite');
          let failure: unknown;
          const check = () => {
            try {
              guardRetired();
              return true;
            } catch (error) {
              failure = error;
              tx.abort();
              return false;
            }
          };
          tx.oncomplete = () => resolve();
          tx.onabort = tx.onerror = () =>
            reject(failure ?? new Error('Revoked cache cleanup failed'));
          const erase = () => {
            const rows = tx.objectStore('rows');
            const request = rows.openCursor();
            request.onsuccess = () => {
              if (!check()) return;
              const cursor = request.result;
              if (!cursor) return;
              if ((cursor.value as EncryptedRow).kind === 'record')
                cursor.delete();
              cursor.continue();
            };
            const meta = tx.objectStore('meta');
            meta.delete('cursor');
            for (const domain of Object.keys(domainModules))
              meta.delete('feed:' + domain);
            const changed = meta.put(false, 'sync_enabled');
            changed.onsuccess = () => {
              check();
            };
          };
          if (authority.binding) {
            const request = tx.objectStore('meta').get('authority_binding');
            request.onsuccess = () => {
              if (!check()) return;
              try {
                const stored = validateAuthorityBinding(request.result);
                if (
                  stored?.fingerprint === authority.binding!.fingerprint &&
                  stored.activation === activation
                ) {
                  tx.objectStore('meta').put(
                    {
                      ...stored,
                      retiredThrough: stored.activation,
                      revoked: true,
                    },
                    'authority_binding',
                  );
                  erase();
                }
              } catch (error) {
                failure = error;
                tx.abort();
              }
            };
          } else erase();
        });
      },
      async close() {
        externalListeners.clear();
        channel?.close();
        db.close();
      },
    };
    // Payloads and their scope metadata are authenticated. Index metadata is visible. Same-origin
    // JavaScript can use the non-extractable key; XSS, eviction and device policy remain release gates.
    const workspace = createWorkspaceStore(persistence, options);
    if (authorityRotated)
      channel?.postMessage({
        authorityFingerprint: authority.binding!.fingerprint,
        activation,
        // A rotation retires every preceding activation, including the revoked predecessor.
        retiredThrough: (BigInt(activation!) - 1n).toString(),
      });
    return workspace;
  } catch (error) {
    db.close();
    throw error;
  }
}
