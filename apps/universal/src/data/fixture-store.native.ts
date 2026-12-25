import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { createDraftStore } from './draft-store';
import type { FixtureStore } from './fixture';
import { fixtureCommand } from './fixture';
import { leadFixtureScope, readFixtureLeads, seedFixtureLeads } from './lead-fixture';
import { createSerialExecutor } from './local-resource';
import type { RecordTransaction } from './record-store';
import { createRecordStore } from './record-store';
import { createSqliteOutbox } from './sqlite-outbox';

type Value = string | number | null;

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
    await db.getFirstAsync('SELECT count(*) FROM sqlite_master');

    // Keep the keyed connection private. Expo exclusive transactions create
    // another connection, which must not be assumed to inherit a SQLCipher key.
    const serialize = createSerialExecutor();
    const tx: RecordTransaction = {
      async run(sql: string, ...params: Value[]) {
        await db.runAsync(sql, ...params);
      },
      get: <T,>(sql: string, ...params: Value[]) =>
        db.getFirstAsync<T>(sql, ...params),
      all: <T,>(sql: string, ...params: Value[]) =>
        db.getAllAsync<T>(sql, ...params),
    };
    const records = createRecordStore({
      ...tx,
      async transaction<T>(work: (transaction: RecordTransaction) => Promise<T>) {
        await db.execAsync('BEGIN IMMEDIATE');
        try {
          const value = await work(tx);
          await db.execAsync('COMMIT');
          return value;
        } catch (error) {
          try { await db.execAsync('ROLLBACK'); } catch { /* Preserve original error. */ }
          throw error;
        }
      },
    }, leadFixtureScope);
    const outbox = createSqliteOutbox(
      {
        exec: (sql) => db.execAsync(sql),
        get: tx.get,
      },
      fixtureCommand.scope,
    );
    const drafts = createDraftStore({ exec: (sql) => db.execAsync(sql), get: tx.get }, leadFixtureScope);
    await drafts.initialize();
    await outbox.initialize();
    await records.initialize();
    return {
      read: () => serialize(() => outbox.get(fixtureCommand.id)),
      enqueue: () => serialize(() => outbox.enqueue(fixtureCommand)),
      readLeadDraft: () => serialize(() => drafts.read('new-lead')),
      saveLeadDraft: (expected, body) => serialize(() => drafts.save('new-lead', expected, body)),
      listLeads: () => serialize(async () => {
        await seedFixtureLeads(records);
        return readFixtureLeads(records);
      }),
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
