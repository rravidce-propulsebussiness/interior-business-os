import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { createWorkspaceAuthorityBoundary } from './workspace-authority.ts';
import { withWorkspaceEncryptionKey } from './workspace-encryption-key.ts';
import {
  assertWorkspaceOptions,
  createWorkspaceStore,
} from './workspace-core.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';
import type { WorkspaceSqlExecutor } from './workspace-sqlite.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
} from './workspace-types.ts';
export type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
  WorkspaceRecord,
  WorkspaceDraft,
  WorkspaceData,
} from './workspace-types.ts';

const initializations = new Map<string, Promise<void>>();
async function initializeOnceAtATime<T>(
  name: string,
  open: () => Promise<T>,
): Promise<T> {
  const previous = initializations.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue = previous.then(() => current);
  initializations.set(name, queue);
  await previous;
  try {
    return await open();
  } finally {
    release();
    if (initializations.get(name) === queue) initializations.delete(name);
  }
}

function executor(db: SQLite.SQLiteDatabase): WorkspaceSqlExecutor {
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, ...params) => {
      await db.runAsync(sql, ...params);
    },
    get: <T>(sql: string, ...params: (string | number | null)[]) =>
      db.getFirstAsync<T>(sql, ...params),
    all: <T>(sql: string, ...params: (string | number | null)[]) =>
      db.getAllAsync<T>(sql, ...params),
  };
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
  if (!(await SecureStore.isAvailableAsync()))
    throw new Error('Secure key storage is required');
  openingGuard();
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    JSON.stringify([
      options.access.kind,
      options.scope.userId,
      options.scope.organizationId,
    ]),
  );
  const keyName = `business_os_v3_workspace_${digest}`;
  const databaseName = `business-os-v3-${options.access.kind}-${digest}.sqlite`;
  return initializeOnceAtATime(keyName, () =>
    withWorkspaceEncryptionKey({
      assertCurrent: openingGuard,
      readKey: () => SecureStore.getItemAsync(keyName),
      hasLocalFiles: () => {
        // SQLite exposes a native absolute path on Android. FileSystem needs
        // a file URI, not a scheme-less path. Inspect the exact same directory
        // on both native platforms, without opening or modifying SQLite.
        const directory = SQLite.defaultDatabaseDirectory;
        const uri = directory.startsWith('file:///')
          ? directory
          : directory.startsWith('/') && !directory.startsWith('//')
            ? 'file://' + directory.split('/').map(encodeURIComponent).join('/')
            : null;
        if (!uri) throw new Error('Invalid native database directory');
        return ['', '-wal', '-shm', '-journal'].some(
          (suffix) => new File(uri, databaseName + suffix).info().exists,
        );
      },
      generateKey: async () => {
        const bytes = await Crypto.getRandomBytesAsync(32);
        return Array.from(bytes, (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
      },
      saveKey: (key) =>
        SecureStore.setItemAsync(keyName, key, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
      open: async (key) => {
        const db = await SQLite.openDatabaseAsync(databaseName, {
          useNewConnection: true,
        });
        try {
          openingGuard();
          const cipher = await db.getFirstAsync<{ cipher_version: string }>(
            'PRAGMA cipher_version',
          );
          if (!cipher?.cipher_version)
            throw new Error(
              'SQLCipher is required; this build cannot open workspace data',
            );
          // Strictly validated hex only. Wrong keys fail before schema writes.
          openingGuard();
          await db.execAsync(`PRAGMA key = '${key}'`);
          openingGuard();
          await db.getFirstAsync(
            'SELECT count(*) AS table_count FROM sqlite_master',
          );
          openingGuard();
          const persistence = await createSqliteWorkspacePersistence(
            createSerializedWorkspaceDriver(executor(db), () =>
              db.closeAsync(),
            ),
            options,
          );
          openingGuard();
          return createWorkspaceStore(persistence, options);
        } catch (error) {
          await db.closeAsync();
          throw error;
        }
      },
    }),
  );
}
