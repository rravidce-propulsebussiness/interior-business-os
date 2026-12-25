import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import type { FixtureStore } from './fixture';
import { fixtureCommand } from './fixture';
import { createSqliteOutbox } from './sqlite-outbox';

async function open(): Promise<FixtureStore> {
  const db = await SQLite.openDatabaseAsync('v3-development-fixture.sqlite');
  try {
    const cipher = await db.getFirstAsync<{ cipher_version: string }>(
      'PRAGMA cipher_version',
    );
    if (!cipher?.cipher_version) throw new Error('SQLCipher is required');
    const keyName = 'v3_development_fixture_key';
    let key = await SecureStore.getItemAsync(keyName);
    if (key === null) {
      const bytes = await Crypto.getRandomBytesAsync(32);
      key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync(keyName, key, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Invalid database key');
    await db.execAsync("PRAGMA key = '" + key + "'");
    // Read before schema writes so the wrong key fails closed.
    await db.getFirstAsync('SELECT count(*) FROM sqlite_master');
    const outbox = createSqliteOutbox(
      {
        exec: (sql) => db.execAsync(sql),
        get: <T,>(sql: string, ...params: (string | number | null)[]) =>
          db.getFirstAsync<T>(sql, ...params),
      },
      fixtureCommand.scope,
    );
    await outbox.initialize();
    return {
      read: () => outbox.get(fixtureCommand.id),
      enqueue: () => outbox.enqueue(fixtureCommand),
    };
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

let opened: Promise<FixtureStore> | undefined;
export function openFixtureStore(): Promise<FixtureStore> {
  return (opened ??= open().catch((error: unknown) => {
    opened = undefined;
    throw error;
  }));
}
