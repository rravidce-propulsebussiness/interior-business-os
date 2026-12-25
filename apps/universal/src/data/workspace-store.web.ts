import {
  assertWorkspaceOptions,
  createWorkspaceStore,
  shouldApplyWorkspaceRow,
} from './workspace-core.ts';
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
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
type PreparedRow = { before: EncryptedRow | null; next: WorkspaceRow | null };
const rowKey = (
  kind: WorkspaceRow['kind'],
  module: string,
  id: string,
): string[] => [kind, module, id];
const mapKey = (kind: WorkspaceRow['kind'], module: string, id: string) =>
  JSON.stringify(rowKey(kind, module, id));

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

async function openDatabase(name: string): Promise<IDBDatabase> {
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

async function getEncryptionKey(db: IDBDatabase): Promise<CryptoKey> {
  // Generate outside the IDB transaction, then atomically choose the first stored key.
  // Non-extractable keys rely on browser structured-clone support; failure has no plaintext fallback.
  const candidate = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['keys', 'rows'], 'readwrite');
    const request = tx.objectStore('keys').get('encryption');
    let key: CryptoKey | undefined;
    let error: Error | undefined;
    tx.oncomplete = () =>
      key
        ? resolve(key)
        : reject(new Error('Workspace encryption key is unavailable'));
    tx.onabort = () =>
      reject(error ?? new Error('Cannot persist browser encryption key'));
    tx.onerror = () =>
      reject(error ?? new Error('Cannot persist browser encryption key'));
    request.onsuccess = () => {
      const existing = request.result as CryptoKey | undefined;
      if (existing) {
        if (
          existing.type !== 'secret' ||
          existing.extractable ||
          existing.algorithm.name !== 'AES-GCM'
        ) {
          error = new Error('Invalid browser workspace encryption key');
          tx.abort();
        } else key = existing;
        return;
      }
      const count = tx.objectStore('rows').count();
      count.onsuccess = () => {
        if (count.result !== 0) {
          error = new Error(
            'Existing workspace has lost its encryption key; recovery is required',
          );
          tx.abort();
          return;
        }
        key = candidate;
        tx.objectStore('keys').add(key, 'encryption');
      };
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
    bytesEqual(a.iv, b.iv) &&
    bytesEqual(new Uint8Array(a.ciphertext), new Uint8Array(b.ciphertext))
  );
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
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) {
    throw new Error(
      'Persistent encrypted browser storage requires IndexedDB and WebCrypto in a secure context',
    );
  }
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
    const key = await getEncryptionKey(db);
    const activeWrites = new Set<IDBTransaction>();
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(
            `business-os-v3-${options.access.kind}-${digest}`,
          )
        : null;
    const externalListeners = new Set<() => void>();
    if (channel)
      channel.onmessage = () => {
        for (const listener of externalListeners) listener();
      };
    function associatedData(
      row: Omit<WorkspaceRow, 'json'>,
    ): Uint8Array<ArrayBuffer> {
      return new TextEncoder().encode(
        JSON.stringify([
          scopeIdentity,
          row.kind,
          row.module,
          row.id,
          row.status,
          row.revision,
          row.updatedAt,
          row.deleted,
        ]),
      );
    }
    async function seal(row: WorkspaceRow): Promise<EncryptedRow> {
      const { json, ...metadata } = row;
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
        return {
          ...metadata,
          json: new TextDecoder('utf-8', { fatal: true }).decode(plaintext),
        };
      } catch {
        throw new Error('Workspace record failed integrity verification');
      }
    }
    const persistence: WorkspacePersistence = {
      async get(kind, module, id) {
        const value = await readRequest<EncryptedRow>(
          db,
          'rows',
          rowKey(kind, module, id),
        );
        return value ? unseal(value) : null;
      },
      async list(kind, module, query) {
        const values = await new Promise<EncryptedRow[]>((resolve, reject) => {
          const tx = db.transaction('rows', 'readonly');
          const hasStatus = query.status !== undefined;
          const index = tx
            .objectStore('rows')
            .index(hasStatus ? 'status_page' : 'module_page');
          const prefix = hasStatus
            ? [kind, module, query.status!]
            : [kind, module];
          const request = index.openCursor(
            IDBKeyRange.bound(prefix, [...prefix, '\uffff']),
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
          tx.onabort = () => reject(new Error('Workspace page read aborted'));
          tx.onerror = () => reject(new Error('Workspace page read failed'));
        });
        return Promise.all(values.map(unseal));
      },
      getCursor: () => readRequest<string>(db, 'meta', 'cursor'),
      async getSettings() {
        return {
          syncEnabled:
            (await readRequest<boolean>(db, 'meta', 'sync_enabled')) === true,
        };
      },
      async commit(change, guard) {
        guard();
        // Crypto runs before IDB transactions, which otherwise auto-close across async crypto waits.
        // Compare-and-swap inside the final transaction prevents a concurrent tab from being overwritten.
        const prepared = new Map<string, PreparedRow>();
        for (const write of change.writes) {
          const kind = write.type === 'put' ? write.row.kind : 'draft';
          const recordModule =
            write.type === 'put' ? write.row.module : write.module;
          const id = write.type === 'put' ? write.row.id : write.id;
          const identity = mapKey(kind, recordModule, id);
          let entry = prepared.get(identity);
          if (!entry) {
            const before = await readRequest<EncryptedRow>(
              db,
              'rows',
              rowKey(kind, recordModule, id),
            );
            entry = { before, next: before ? await unseal(before) : null };
            prepared.set(identity, entry);
          }
          if (write.type === 'delete-draft') entry.next = null;
          else if (shouldApplyWorkspaceRow(entry.next, write.row))
            entry.next = write.row;
        }
        const changes = await Promise.all(
          Array.from(prepared, async ([identity, value]) => ({
            identity: JSON.parse(identity) as string[],
            before: value.before,
            next: value.next ? await seal(value.next) : null,
          })),
        );
        guard();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['rows', 'meta'], 'readwrite');
          activeWrites.add(tx);
          let failure: unknown;
          const abort = (error: unknown) => {
            failure = error;
            tx.abort();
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
          const cursor = meta.get('cursor');
          cursor.onsuccess = () => {
            try {
              guard();
              if (
                change.cursor &&
                (cursor.result ?? null) !== change.cursor.expected
              ) {
                throw new Error(
                  'Stale synchronization cursor; reload before applying changes',
                );
              }
              let remaining = changes.length;
              const finish = () => {
                guard();
                if (change.cursor) meta.put(change.cursor.next, 'cursor');
                if (change.syncEnabled !== undefined)
                  meta.put(change.syncEnabled, 'sync_enabled');
              };
              if (!remaining) {
                finish();
                return;
              }
              for (const change of changes) {
                const current = rows.get(change.identity);
                current.onsuccess = () => {
                  try {
                    guard();
                    if (
                      !identical(
                        (current.result as EncryptedRow | undefined) ?? null,
                        change.before,
                      )
                    ) {
                      throw new Error(
                        'Concurrent workspace change; reload before retrying',
                      );
                    }
                    if (change.next) rows.put(change.next);
                    else rows.delete(change.identity);
                    if (--remaining === 0) finish();
                  } catch (error) {
                    abort(error);
                  }
                };
              }
            } catch (error) {
              abort(error);
            }
          };
        });
        channel?.postMessage({ changed: true });
      },
      subscribeExternal(listener) {
        externalListeners.add(listener);
        return () => {
          externalListeners.delete(listener);
        };
      },
      retire() {
        for (const tx of activeWrites) {
          try {
            tx.abort();
          } catch {
            /* Already committed/aborted. */
          }
        }
      },
      async close() {
        externalListeners.clear();
        channel?.close();
        db.close();
      },
    };
    // Payloads are encrypted; index metadata (IDs/module/status) remains visible. A same-origin XSS
    // can use the stored CryptoKey. Browser persistence/eviction and device trust need separate policy.
    return createWorkspaceStore(persistence, options);
  } catch (error) {
    db.close();
    throw error;
  }
}
